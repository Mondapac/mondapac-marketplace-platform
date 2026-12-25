import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';

/** `unknown`: a shop has no payout account, or Stripe does not show enough of it to tell. */
export type PayoutAccountMatch = 'same' | 'different' | 'unknown';

export type PayoutAccountMatchFailure =
  | AccessDenied
  | { readonly code: 'validation.failed' }
  /** Stripe could not answer now: ask again later. */
  | { readonly code: 'payments.unavailable' };

/**
 * Whether two shops are paid into the same bank account (marketing plan PR 3.5, R16), compared here
 * from what Stripe shows at this moment, and whether one changed its account (PR 3.6). Nothing of the
 * accounts is stored, logged or returned.
 */
export interface PaymentsAccountMatchFacade {
  /** Rule `system`; it calls Stripe, so never inside a unit. */
  samePayoutAccount(
    context: CallContext,
    first: Id<'Seller'>,
    second: Id<'Seller'>,
  ): Promise<Result<PayoutAccountMatch, PayoutAccountMatchFailure>>;

  /** Rule `system`; from what is stored. Never inside a unit. */
  payoutAccountChange(
    context: CallContext,
    sellerId: Id<'Seller'>,
    since: Temporal.Instant,
  ): Promise<Result<PayoutAccountChange, PayoutAccountMatchFailure>>;
}

/** Whether a shop's payout account changed; when, how or to which bank is not said. */
export interface PayoutAccountChange {
  /** A change after the moment asked about. The first account a shop connects is no change. */
  readonly changed: boolean;
  /** The waiting time after a change is not over. */
  readonly waiting: boolean;
}

/** Nest token of the {@link PaymentsAccountMatchFacade}, exported by `PaymentsModule`. */
export const PAYMENTS_ACCOUNT_MATCH_FACADE = Symbol('PAYMENTS_ACCOUNT_MATCH_FACADE');
