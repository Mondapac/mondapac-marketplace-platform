import type { CallContext, Id, Temporal } from '@mondapac/shared-kernel';

export const PAYOUT_ACCOUNT_STATES = Symbol('COMMISSION_PAYOUTS_PAYOUT_ACCOUNT_STATES');

export const PAYOUT_ACCOUNT_STATE_NAMES = [
  'remindable',
  'reminded-today',
  'in-review',
  'rejected',
  'cooling-off',
  'ready',
] as const;
export type PayoutAccountStateName = (typeof PAYOUT_ACCOUNT_STATE_NAMES)[number];

/** Where a seller's payout account stands, as far as an admin can do something about it. */
export interface PayoutAccountState {
  readonly state: PayoutAccountStateName;
  /** The end of a running bank-change waiting period. */
  readonly coolingOffUntil: Temporal.Instant | null;
}

/** payments, asked under the admin's own context. */
export interface PayoutAccountStates {
  /** `unavailable` when it cannot be read, or the admin may not see payout accounts. */
  statesOf(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<string, PayoutAccountState> | 'unavailable'>;
}
