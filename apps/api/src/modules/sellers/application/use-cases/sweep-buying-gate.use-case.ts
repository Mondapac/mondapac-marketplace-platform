import { Logger } from '@nestjs/common';
import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, IdGenerator, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { OutboxWriter } from '../../../../platform/events/outbox-writer';
import {
  NO_PAYOUT_ACCOUNT,
  TERMS_NOT_ACCEPTED,
  type BuyingGateReason,
} from '../../domain/buying-gate';
import { SellerBuyingGateChanged } from '../../domain/events';
import { readBuyingGate, type BuyingGateDependencies } from '../buying-gate/read-buying-gate';
import type { BuyingGateState, BuyingGateStateRepository } from '../ports/buying-gate';
import { stoppedByPayoutAccount } from '../payout-account/payout-account-gate';
import type { PayoutAccountPolicy } from '../ports/payout-account-cases';
import type { SellingFactsRepository } from '../ports/selling-facts.repository';
import type { TermsAcceptancePolicy } from '../ports/terms-requests';
import { stoppedByTerms } from '../terms-request/terms-gate';

/** Sellers one step of the sweep reads; the reader's limit. */
export const BUYING_GATE_SWEEP_BATCH = 100;

export interface SweepBuyingGateDependencies extends BuyingGateDependencies {
  readonly buyingGateStates: BuyingGateStateRepository;
  readonly sellingFacts: SellingFactsRepository;
  readonly termsPolicy: TermsAcceptancePolicy;
  readonly payoutAccountPolicy: PayoutAccountPolicy;
  readonly outbox: OutboxWriter;
  readonly ids: IdGenerator;
}

export interface SweptBuyingGate {
  readonly sellers: number;
  readonly closed: number;
  readonly opened: number;
  readonly failed: number;
}

/**
 * `sellers.sweep-buying-gate` (ADR-0073 decision 3.6), system actor, one Market per run. A rule of the
 * Market or the adviser's topic changes, or a deadline that closes passes (of the tax registration, or
 * the days to accept the Seller terms or to finish the payout account), without any write on the seller, so this run compares
 * every approved seller with the state the last run saw and, when it closed or
 * opened, writes the state and `sellers.buying-gate-changed.v1` in one unit; `search` then syncs the
 * seller's Offers. Only lists wait for it: cart and checkout ask `sellingEligibility` live. Where the
 * gate is not enforced only the Seller terms and a missing payout account close a seller. Two runs at once write one event: the state's version
 * decides. One seller never stops the others; a failed read of a batch fails the run.
 */
export class SweepBuyingGate extends UseCase<void, SweptBuyingGate, never> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.sweep-buying-gate',
    rule: { kind: 'system' },
  };

  readonly #logger = new Logger('SweepBuyingGate');

  constructor(
    gate: UseCaseGate,
    private readonly deps: SweepBuyingGateDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext): Promise<Result<SweptBuyingGate, never>> {
    const { market } = context;
    const { unitOfWork, buyingGateStates, buyingGatePolicy, sellingFacts } = this.deps;
    const rule = await buyingGatePolicy.read(context);
    // Nothing is stored or announced on a guess: the job fails, and its next run tries again.
    if (!rule.fresh) throw new Error('the rule of the buying gate cannot be read');
    const counts = { sellers: 0, closed: 0, opened: 0, failed: 0 };
    let after: Id<'Seller'> | null = null;
    for (;;) {
      const from: Id<'Seller'> | null = after;
      const read = await unitOfWork.run(
        market,
        async () => {
          const sellerIds = await buyingGateStates.approvedAfter(
            market,
            from,
            BUYING_GATE_SWEEP_BATCH,
          );
          return ok({
            sellerIds,
            states: await buyingGateStates.statesOf(market, sellerIds),
            facts: await sellingFacts.approvedSellingFacts(market, sellerIds),
          });
        },
        { readOnly: true },
      );
      if (!read.ok) return read;
      const { sellerIds, states, facts } = read.value;
      const gate = rule.enforced ? await readBuyingGate(this.deps, context, sellerIds, rule) : null;
      const stopped = await stoppedByTerms(
        this.deps.termsPolicy,
        context,
        facts,
        this.deps.clock.now(),
      );
      const unpayable = await stoppedByPayoutAccount(
        this.deps.payoutAccountPolicy,
        context,
        facts,
        this.deps.clock.now(),
      );
      for (const sellerId of sellerIds) {
        counts.sellers += 1;
        const reason =
          gate?.get(sellerId)?.reason ??
          (stopped.has(sellerId)
            ? TERMS_NOT_ACCEPTED
            : unpayable.has(sellerId)
              ? NO_PAYOUT_ACCOUNT
              : null);
        const before = states.get(sellerId) ?? { reason: null, version: 0 };
        if (reason === before.reason) continue;
        try {
          if (!(await this.write(context, sellerId, reason, before))) continue;
          if (before.reason === null) counts.closed += 1;
          else if (reason === null) counts.opened += 1;
        } catch (error) {
          counts.failed += 1;
          this.#logger.error({
            msg: 'sellers.sweep-buying-gate.seller-failed',
            error: error instanceof Error ? error.name : 'unknown',
            sellerId,
            marketId: market.marketId,
            correlationId: context.correlationId,
          });
        }
      }
      if (sellerIds.length < BUYING_GATE_SWEEP_BATCH) return ok(counts);
      after = sellerIds[sellerIds.length - 1]!;
    }
  }

  /** The new state, and the event when the seller closed or opened; false when another run was first. */
  private async write(
    context: CallContext,
    sellerId: Id<'Seller'>,
    reason: BuyingGateReason | null,
    before: BuyingGateState,
  ): Promise<boolean> {
    const { unitOfWork, buyingGateStates, outbox, ids, clock } = this.deps;
    const now = clock.now();
    const written = await unitOfWork.run<boolean, never>(context.market, async () => {
      const state = { reason, version: before.version + 1 };
      if (!(await buyingGateStates.save(context.market, sellerId, state, now))) return ok(false);
      if ((reason === null) !== (before.reason === null)) {
        await outbox.append(context, [
          SellerBuyingGateChanged.record({
            aggregateId: ids.next(),
            aggregateVersion: 1,
            occurredAt: now,
            payload: { sellerId },
          }),
        ]);
      }
      return ok(true);
    });
    return written.ok && written.value;
  }
}
