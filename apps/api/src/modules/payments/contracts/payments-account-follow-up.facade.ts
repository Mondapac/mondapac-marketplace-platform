import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';
import type { FollowUpState } from '../domain/account-follow-up';

/** Where one seller's payout account stands for the admin who follows it up. */
export interface AccountFollowUp {
  readonly sellerId: string;
  readonly state: FollowUpState;
  /** The end of a running bank-change waiting period, or null. */
  readonly coolingOffUntil: Temporal.Instant | null;
}

export type AccountFollowUpFailure =
  AccessDenied | { readonly code: 'validation.failed' } | { readonly code: 'payments.unavailable' };

/** What an admin's list of held money asks of payments (accounting 2.2). */
export interface PaymentsAccountFollowUpFacade {
  /**
   * The state of each seller's payout account, also of a seller who never started one. Needs
   * `payments.connected-account.view`. No Stripe id, bank detail or requirement content. Never
   * inside a unit.
   */
  accountFollowUps(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<Result<readonly AccountFollowUp[], AccountFollowUpFailure>>;
}

/** Nest token of the {@link PaymentsAccountFollowUpFacade}, exported by `PaymentsModule`. */
export const PAYMENTS_ACCOUNT_FOLLOW_UP_FACADE = Symbol('PAYMENTS_ACCOUNT_FOLLOW_UP_FACADE');
