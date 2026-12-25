import type { CallContext, Id, Result } from '@mondapac/shared-kernel';

/**
 * What promotions does for a buyer's account erasure (customers account deletion). Runs one use
 * case with the caller's `CallContext` unchanged; rule `system`. Not exposed over HTTP.
 */
export interface PromotionsPrivacyFacade {
  /**
   * Ends the buyer's open personal coupons, and answers how many; takes the codes they added out of
   * their account. Safe to run twice.
   */
  forgetBuyer(
    context: CallContext,
    accountId: Id<'Account'>,
  ): Promise<Result<{ readonly coupons: number }, { readonly code: string }>>;
}

/** Nest token of the {@link PromotionsPrivacyFacade}, provided and exported by `PromotionsModule`. */
export const PROMOTIONS_PRIVACY_FACADE = Symbol('PROMOTIONS_PRIVACY_FACADE');
