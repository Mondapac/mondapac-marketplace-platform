import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';

/** `unknown`: a shop has no payout account, or Stripe does not show enough of it to tell. */
export type PayoutAccountMatch = 'same' | 'different' | 'unknown';

export type PayoutAccountMatchFailure =
  | AccessDenied
  | { readonly code: 'validation.failed' }
  /** Stripe could not answer now: ask again later. */
  | { readonly code: 'payments.unavailable' };

/**
 * Whether two shops are paid into the same bank account (marketing plan PR 3.5, R16). Compared here,
 * from what Stripe shows at this moment; nothing of the accounts is stored, logged or returned.
 */
export interface PaymentsAccountMatchFacade {
  /** Rule `system`; it calls Stripe, so never inside a unit. */
  samePayoutAccount(
    context: CallContext,
    first: Id<'Seller'>,
    second: Id<'Seller'>,
  ): Promise<Result<PayoutAccountMatch, PayoutAccountMatchFailure>>;
}

/** Nest token of the {@link PaymentsAccountMatchFacade}, exported by `PaymentsModule`. */
export const PAYMENTS_ACCOUNT_MATCH_FACADE = Symbol('PAYMENTS_ACCOUNT_MATCH_FACADE');
