import type { CallContext, Id, Result } from '@mondapac/shared-kernel';

/**
 * What loyalty does for a buyer's account erasure (customers account deletion). Runs one use case
 * with the caller's `CallContext` unchanged; rule `system`. Not exposed over HTTP.
 */
export interface LoyaltyPrivacyFacade {
  /** Ends the buyer's points and closes the points account for good. Safe to run twice. */
  forgetBuyer(
    context: CallContext,
    accountId: Id<'Account'>,
  ): Promise<Result<{ readonly closed: boolean }, { readonly code: string }>>;
}

/** Nest token of the {@link LoyaltyPrivacyFacade}, provided and exported by `LoyaltyModule`. */
export const LOYALTY_PRIVACY_FACADE = Symbol('LOYALTY_PRIVACY_FACADE');
