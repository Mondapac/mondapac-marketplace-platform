import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { PayoutAccountStates } from '../application/ports/payout-account-states';

/**
 * {@link PayoutAccountStates} until `CommissionPayoutsDisputesModule` binds payments' at start
 * (payments reaches this module through ordering): nothing can be told of any account.
 */
export class LateBoundPayoutAccountStates implements PayoutAccountStates {
  #bound: PayoutAccountStates | null = null;

  bind(states: PayoutAccountStates): void {
    this.#bound = states;
  }

  statesOf(context: CallContext, sellerIds: readonly Id<'Seller'>[]) {
    return this.#bound === null
      ? Promise.resolve('unavailable' as const)
      : this.#bound.statesOf(context, sellerIds);
  }
}
