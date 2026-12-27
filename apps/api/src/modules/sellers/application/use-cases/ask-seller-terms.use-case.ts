import { Logger } from '@nestjs/common';
import { ok } from '@mondapac/shared-kernel';
import type {
  CallContext,
  Clock,
  Id,
  IdGenerator,
  Result,
  Temporal,
} from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { OutboxWriter } from '../../../../platform/events/outbox-writer';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { SellerTermsNoticeDue } from '../../domain/events';
import {
  termsStepOf,
  type TermsNotice,
  type TermsRequest,
  type TermsStep,
} from '../../domain/terms-request';
import type { BuyingGateStateRepository } from '../ports/buying-gate';
import type { SellerAccessReader } from '../ports/seller-access-reader';
import type { SellingFactsRepository } from '../ports/selling-facts.repository';
import type {
  SellerTermsRecords,
  TermsAcceptancePolicy,
  TermsRequestRepository,
} from '../ports/terms-requests';

/** Sellers one step reads; the limit of every reader it asks. */
const BATCH = 100;
/** Sellers told something in one run, so that a new version does not send every mail at once. */
export const TERMS_NOTICES_A_RUN = 500;

export interface AskSellerTermsDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly buyingGateStates: Pick<BuyingGateStateRepository, 'approvedAfter'>;
  readonly sellingFacts: Pick<SellingFactsRepository, 'approvedSellingFacts'>;
  readonly accessReader: Pick<SellerAccessReader, 'accessOfMany'>;
  readonly termsPolicy: TermsAcceptancePolicy;
  readonly termsRequests: TermsRequestRepository;
  readonly termsRecords: Pick<SellerTermsRecords, 'sellerTermsAcceptedBy'>;
  readonly outbox: OutboxWriter;
  readonly ids: IdGenerator;
  readonly clock: Clock;
}

export interface AskedSellerTerms {
  readonly asked: number;
  readonly reminded: number;
  readonly stopped: number;
  readonly accepted: number;
  readonly closed: number;
  readonly failed: number;
}
type Counted = Exclude<keyof AskedSellerTerms, 'failed'>;

/**
 * `sellers.ask-seller-terms` (lawyer's answer 10), system actor, one Market per run: asks every
 * approved seller that did not accept the published Seller terms, reminds it before its days are over,
 * and tells it when its sales have stopped. What is told goes out as `sellers.terms-notice-due.v1`, in
 * the unit that keeps it, so a seller is told once. It stops nobody: the may-sell contract reads the
 * request live. While the rule `seller-terms-acceptance` asks nobody, open requests are closed and
 * nothing is sent. A rule, a page or an access state that cannot be read fails the run and changes
 * nothing. One seller never stops the others.
 */
export class AskSellerTerms extends UseCase<void, AskedSellerTerms, never> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.ask-seller-terms',
    rule: { kind: 'system' },
  };

  readonly #logger = new Logger('AskSellerTerms');

  constructor(
    gate: UseCaseGate,
    private readonly deps: AskSellerTermsDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext): Promise<Result<AskedSellerTerms, never>> {
    const { market } = context;
    const { clock, unitOfWork, termsPolicy, termsRequests, termsRecords } = this.deps;
    const counts = { asked: 0, reminded: 0, stopped: 0, accepted: 0, closed: 0, failed: 0 };
    const rule = await termsPolicy.rule(context);
    if (rule.whenNew === 'not-asked') {
      for (;;) {
        const now = clock.now();
        const closed = await unitOfWork.run<number, never>(market, async () =>
          ok(await termsRequests.closeOpen(market, BATCH, now)),
        );
        if (!closed.ok) return closed;
        counts.closed += closed.value;
        if (closed.value === 0) return ok(counts);
      }
    }
    let after: Id<'Seller'> | null = null;
    for (;;) {
      const batch = await this.#read(context, after);
      const { sellerIds } = batch;
      if (sellerIds.length > 0) {
        const terms = await termsRecords.sellerTermsAcceptedBy(context, sellerIds);
        if (!terms.ok) throw new Error(`the Seller terms cannot be read: ${terms.error.code}`);
        const access = await this.deps.accessReader.accessOfMany(context, sellerIds);
        for (const sellerId of sellerIds) {
          if (counts.asked + counts.reminded + counts.stopped >= TERMS_NOTICES_A_RUN) {
            return ok(counts);
          }
          const facts = batch.facts.get(sellerId);
          if (facts === undefined) continue;
          const now = clock.now();
          try {
            const step = termsStepOf({
              rule,
              publishedNo: terms.value?.versionNo ?? null,
              accepted: terms.value?.accepted.has(sellerId) ?? false,
              approved: access.get(sellerId) === 'approved',
              open: batch.open.get(sellerId) ?? null,
              timeZone: facts.operatingTimezone,
              now,
            });
            const done = await this.#write(context, sellerId, step, now);
            if (done !== null) counts[done] += 1;
          } catch (error) {
            counts.failed += 1;
            this.#logger.error({
              msg: 'sellers.ask-seller-terms.seller-failed',
              error: error instanceof Error ? error.name : 'unknown',
              sellerId,
              marketId: market.marketId,
              correlationId: context.correlationId,
            });
          }
        }
      }
      if (sellerIds.length < BATCH) return ok(counts);
      after = sellerIds[sellerIds.length - 1]!;
    }
  }

  async #read({ market }: CallContext, after: Id<'Seller'> | null) {
    const { unitOfWork, buyingGateStates, sellingFacts, termsRequests } = this.deps;
    const read = await unitOfWork.run(
      market,
      async () => {
        const sellerIds = await buyingGateStates.approvedAfter(market, after, BATCH);
        return ok({
          sellerIds,
          facts: await sellingFacts.approvedSellingFacts(market, sellerIds),
          open: await termsRequests.openOf(market, sellerIds),
        });
      },
      { readOnly: true },
    );
    if (!read.ok) throw new Error('ask-seller-terms: the read failed');
    return read.value;
  }

  /** What was done; null: nothing, or another run or the seller was first. */
  async #write(
    context: CallContext,
    sellerId: Id<'Seller'>,
    step: TermsStep,
    now: Temporal.Instant,
  ): Promise<Counted | null> {
    if (step.kind === 'none') return null;
    const { market } = context;
    const { unitOfWork, termsRequests, ids } = this.deps;
    const written = await unitOfWork.run<Counted | null, never>(market, async () => {
      switch (step.kind) {
        case 'accepted':
          return ok(
            (await termsRequests.end(market, step.request, 'accepted', now)) ? 'accepted' : null,
          );
        case 'close':
          return ok(
            (await termsRequests.end(market, step.request, 'closed', now)) ? 'closed' : null,
          );
        case 'ask': {
          const { replaces } = step;
          if (replaces !== null && !(await termsRequests.end(market, replaces, 'closed', now))) {
            return ok(null);
          }
          const request = { id: ids.next<'SellerTermsRequest'>(), sellerId, ...step.next };
          if (!(await termsRequests.add(market, request))) return ok(null);
          await this.#tell(context, request, 'asked', now);
          return ok('asked');
        }
        case 'change':
          if (!(await termsRequests.change(market, step.next))) return ok(null);
          if (step.notice === null) return ok(null);
          await this.#tell(context, step.next, step.notice, now);
          return ok(step.notice === 'reminder' ? 'reminded' : 'stopped');
      }
    });
    return written.ok ? written.value : null;
  }

  #tell(
    context: CallContext,
    request: TermsRequest,
    notice: TermsNotice,
    now: Temporal.Instant,
  ): Promise<void> {
    return this.deps.outbox.append(context, [
      SellerTermsNoticeDue.record({
        aggregateId: request.id,
        aggregateVersion: request.version,
        occurredAt: now,
        payload: { requestId: request.id, sellerId: request.sellerId, notice },
      }),
    ]);
  }
}
