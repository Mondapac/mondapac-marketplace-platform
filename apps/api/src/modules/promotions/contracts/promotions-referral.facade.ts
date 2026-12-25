import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';

/** The most referrals one page holds. */
export const REFERRAL_PAGE_LIMIT = 500;

/** One buyer whom another buyer's code brought, and when the code was applied. */
export interface ReferredCustomer {
  readonly accountId: Id<'Account'>;
  readonly referrerAccountId: Id<'Account'>;
  readonly appliedAt: Temporal.Instant;
}

export type ReferralReadFailure = { readonly code: string };

/**
 * What `marketing` reads of the friend referrals made before it owned the source of every buyer
 * account (marketing plan PR 3.2; ADR-0065). Each read is one read-only unit.
 */
export interface PromotionsReferralFacade {
  /** The signed-in customer's own referral, or null. Rule `own-resources`, a customer only. */
  ownReferral(context: CallContext): Promise<Result<ReferredCustomer | null, ReferralReadFailure>>;
  /**
   * The referrals after an account id, by the referred account, at most `limit` (1 to
   * {@link REFERRAL_PAGE_LIMIT}), whatever became of them. Rule `system`.
   */
  referredAfter(
    context: CallContext,
    page: { readonly after: Id<'Account'> | null; readonly limit: number },
  ): Promise<Result<readonly ReferredCustomer[], ReferralReadFailure>>;
}

/** Nest token of the {@link PromotionsReferralFacade}, exported by `PromotionsModule`. */
export const PROMOTIONS_REFERRAL_FACADE = Symbol('PROMOTIONS_REFERRAL_FACADE');
