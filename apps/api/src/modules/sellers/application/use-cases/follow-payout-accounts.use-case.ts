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
import { SellerPayoutAccountNoticeDue } from '../../domain/events';
import {
  payoutAccountStepOf,
  type PayoutAccountCase,
  type PayoutAccountNotice,
  type PayoutAccountStep,
} from '../../domain/payout-account-case';
import type { BuyingGateStateRepository } from '../ports/buying-gate';
import type {
  PayoutAccountCaseRepository,
  PayoutAccountFactsReader,
  PayoutAccountPolicy,
} from '../ports/payout-account-cases';
import type { SellerAccessReader } from '../ports/seller-access-reader';
import type { SellingFactsRepository } from '../ports/selling-facts.repository';

/** Sellers one step reads; the limit of every reader it asks. */
const BATCH = 100;
/** Sellers told something in one run, so that switching the rule on does not send every mail at once. */
export const PAYOUT_ACCOUNT_NOTICES_A_RUN = 500;

export interface FollowPayoutAccountsDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly buyingGateStates: Pick<BuyingGateStateRepository, 'approvedAfter'>;
  readonly sellingFacts: Pick<SellingFactsRepository, 'approvedSellingFacts'>;
  readonly accessReader: Pick<SellerAccessReader, 'accessOfMany'>;
  readonly payoutAccountPolicy: PayoutAccountPolicy;
  readonly payoutAccountFacts: PayoutAccountFactsReader;
  readonly payoutAccountCases: PayoutAccountCaseRepository;
  readonly outbox: OutboxWriter;
  readonly ids: IdGenerator;
  readonly clock: Clock;
}

export interface FollowedPayoutAccounts {
  readonly opened: number;
  readonly reminded: number;
  readonly stopped: number;
  readonly reviews: number;
  /** Changed without a word to the seller. */
  readonly changed: number;
  readonly closed: number;
  readonly failed: number;
}
type Counted = Exclude<keyof FollowedPayoutAccounts, 'failed'>;

const COUNTED = { reminder: 'reminded', stopped: 'stopped', review: 'reviews' } as const;

/**
 * `sellers.follow-payout-accounts` (lawyer's answer 8), system actor, one Market per run: tells every
 * approved seller that has paid orders and no payout account until when to finish it, reminds it, tells
 * it when its new sales have stopped, and asks a person to review the case. What is told goes out as
 * `sellers.payout-account-notice-due.v1`, in the unit that keeps it, so a seller is told once. It stops
 * nobody and holds no money: the may-sell contract reads the case live, and commission-payouts places
 * the hold of the review. While the rule `seller-payout-account` asks for nothing, open cases are closed
 * and nothing is sent. A rule, an account or an access state that cannot be read fails the run and
 * changes nothing more. One seller never stops the others.
 */
export class FollowPayoutAccounts extends UseCase<void, FollowedPayoutAccounts, never> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.follow-payout-accounts',
    rule: { kind: 'system' },
  };

  readonly #logger = new Logger('FollowPayoutAccounts');

  constructor(
    gate: UseCaseGate,
    private readonly deps: FollowPayoutAccountsDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext): Promise<Result<FollowedPayoutAccounts, never>> {
    const { market } = context;
    const { clock, unitOfWork, payoutAccountPolicy, payoutAccountCases } = this.deps;
    const told = { opened: 0, reminded: 0, stopped: 0, reviews: 0 };
    const counts = { ...told, changed: 0, closed: 0, failed: 0 };
    const rule = await payoutAccountPolicy.rule(context);
    if (rule.whenMissing === 'nothing') {
      for (;;) {
        const now = clock.now();
        const closed = await unitOfWork.run<number, never>(market, async () =>
          ok(await payoutAccountCases.closeOpen(market, BATCH, now)),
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
        const accounts = await this.deps.payoutAccountFacts.factsOf(context, sellerIds);
        const access = await this.deps.accessReader.accessOfMany(context, sellerIds);
        for (const sellerId of sellerIds) {
          const { opened, reminded, stopped, reviews } = counts;
          if (opened + reminded + stopped + reviews >= PAYOUT_ACCOUNT_NOTICES_A_RUN) {
            return ok(counts);
          }
          const facts = batch.facts.get(sellerId);
          const account = accounts.get(sellerId);
          if (facts === undefined || account === undefined) continue;
          const now = clock.now();
          try {
            const step = payoutAccountStepOf({
              rule,
              ...account,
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
              msg: 'sellers.follow-payout-accounts.seller-failed',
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
    const { unitOfWork, buyingGateStates, sellingFacts, payoutAccountCases } = this.deps;
    const read = await unitOfWork.run(
      market,
      async () => {
        const sellerIds = await buyingGateStates.approvedAfter(market, after, BATCH);
        return ok({
          sellerIds,
          facts: await sellingFacts.approvedSellingFacts(market, sellerIds),
          open: await payoutAccountCases.openOf(market, sellerIds),
        });
      },
      { readOnly: true },
    );
    if (!read.ok) throw new Error('follow-payout-accounts: the read failed');
    return read.value;
  }

  /** What was done; null: nothing, or another run was first. */
  async #write(
    context: CallContext,
    sellerId: Id<'Seller'>,
    step: PayoutAccountStep,
    now: Temporal.Instant,
  ): Promise<Counted | null> {
    if (step.kind === 'none') return null;
    const { market } = context;
    const { unitOfWork, payoutAccountCases, ids } = this.deps;
    const written = await unitOfWork.run<Counted | null, never>(market, async () => {
      switch (step.kind) {
        case 'close':
          return ok((await payoutAccountCases.close(market, step.open, now)) ? 'closed' : null);
        case 'open': {
          const { replaces } = step;
          if (replaces !== null) {
            const closed =
              replaces.toldAt === null
                ? await payoutAccountCases.closeUntold(market, replaces, now)
                : await payoutAccountCases.close(market, replaces, now);
            if (!closed) return ok(null);
          }
          const opened = { id: ids.next<'SellerPayoutAccountCase'>(), sellerId, ...step.next };
          if (!(await payoutAccountCases.add(market, opened))) return ok(null);
          await this.#tell(context, opened, 'asked', now);
          return ok('opened');
        }
        case 'change':
          if (!(await payoutAccountCases.change(market, step.next))) return ok(null);
          if (step.notice === null) return ok('changed');
          await this.#tell(context, step.next, step.notice, now);
          return ok(COUNTED[step.notice]);
      }
    });
    return written.ok ? written.value : null;
  }

  #tell(
    context: CallContext,
    open: PayoutAccountCase,
    notice: PayoutAccountNotice,
    now: Temporal.Instant,
  ): Promise<void> {
    return this.deps.outbox.append(context, [
      SellerPayoutAccountNoticeDue.record({
        aggregateId: open.id,
        aggregateVersion: open.version,
        occurredAt: now,
        payload: { caseId: open.id, sellerId: open.sellerId, notice },
      }),
    ]);
  }
}
