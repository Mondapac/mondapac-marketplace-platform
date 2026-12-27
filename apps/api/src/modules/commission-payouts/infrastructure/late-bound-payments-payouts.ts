import type { CallContext, Id, Temporal } from '@mondapac/shared-kernel';
import type {
  AbandonAnswer,
  InstructAnswer,
  PaymentsPayouts,
  PermitAnswer,
  PlatformBalance,
  StoredTransfer,
  TransferLookup,
} from '../application/ports/payout-gateways';

// payments reaches this module through ordering (payments imports ordering, ordering imports
// commission-payouts), so this module cannot import payments without a module cycle. As for the
// dispute reads, it provides this port unbound and refusing ("unavailable": nothing is decided,
// everything is asked again later) and `CommissionPayoutsDisputesModule` binds the real one at start.

export class LateBoundPaymentsPayouts implements PaymentsPayouts {
  #bound: PaymentsPayouts | null = null;

  bind(payouts: PaymentsPayouts): void {
    this.#bound = payouts;
  }

  readiness(context: CallContext, sellerIds: readonly Id<'Seller'>[]) {
    return this.#bound === null
      ? Promise.resolve('unavailable' as const)
      : this.#bound.readiness(context, sellerIds);
  }

  instruct(
    context: CallContext,
    request: Parameters<PaymentsPayouts['instruct']>[1],
  ): Promise<InstructAnswer | 'unavailable'> {
    return this.#bound === null
      ? Promise.resolve('unavailable')
      : this.#bound.instruct(context, request);
  }

  lookup(
    context: CallContext,
    instructionKeys: readonly string[],
  ): Promise<readonly TransferLookup[] | 'unavailable'> {
    return this.#bound === null
      ? Promise.resolve('unavailable')
      : this.#bound.lookup(context, instructionKeys);
  }

  transferOf(
    context: CallContext,
    transferExecutionId: string,
  ): Promise<StoredTransfer | null | 'unavailable'> {
    return this.#bound === null
      ? Promise.resolve('unavailable')
      : this.#bound.transferOf(context, transferExecutionId);
  }

  abandon(context: CallContext, instructionKey: string): Promise<AbandonAnswer | 'unavailable'> {
    return this.#bound === null
      ? Promise.resolve('unavailable')
      : this.#bound.abandon(context, instructionKey);
  }

  platformBalance(context: CallContext): Promise<PlatformBalance | 'unavailable'> {
    return this.#bound === null
      ? Promise.resolve('unavailable')
      : this.#bound.platformBalance(context);
  }

  permitAboveLimit(
    context: CallContext,
    request: Parameters<PaymentsPayouts['permitAboveLimit']>[1],
  ): Promise<PermitAnswer | 'unavailable'> {
    return this.#bound === null
      ? Promise.resolve('unavailable')
      : this.#bound.permitAboveLimit(context, request);
  }

  accountChangedSince(context: CallContext, sellerId: Id<'Seller'>, since: Temporal.Instant) {
    return this.#bound === null
      ? Promise.resolve('unavailable' as const)
      : this.#bound.accountChangedSince(context, sellerId, since);
  }

  lastAccountChange(context: CallContext, sellerId: Id<'Seller'>) {
    return this.#bound === null
      ? Promise.resolve('unavailable' as const)
      : this.#bound.lastAccountChange(context, sellerId);
  }
}
