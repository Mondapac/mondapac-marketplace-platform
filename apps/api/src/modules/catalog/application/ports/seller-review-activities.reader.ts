import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type { SellerActivityUnavailable } from './seller-activity.reader';

/**
 * The activities a seller carries, for an admin's Offer review (business activities v2, phase 5):
 * `sellers.sellerBusinessActivitiesForReview`, in-process only, asked with the caller's context
 * after the use case has checked its own permission. Opens no unit here. Any refusal, missing
 * entry or fault is `access.unavailable` (the approval then refuses: fail closed).
 */
export interface SellerReviewActivitiesReader {
  reviewActivityIdsOf(
    context: CallContext,
    sellerId: Id<'Seller'>,
  ): Promise<Result<readonly Id<'BusinessActivity'>[], SellerActivityUnavailable>>;
}

export const SELLER_REVIEW_ACTIVITIES_READER = Symbol('SELLER_REVIEW_ACTIVITIES_READER');
