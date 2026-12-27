// Public contracts of the reviews module (ADR-0008): the facade interface, the permission keys
// and the audit actions. Other modules may import only what this file exports, through
// ../index.ts.
export { REVIEWS_AUDIT_ACTIONS } from '../domain/audit';
export {
  AUTHOR_REVIEW_REASONS,
  AUTHOR_REVIEW_UPDATES,
  DeliveryProblemFlagged,
  ReviewDisputedForAuthor,
  ReviewUpdateForAuthor,
  SELLER_REVIEW_ALERTS,
  SellerReviewAlertRaised,
  ReviewHeld,
  ReviewHidden,
  ReviewPublished,
  ReviewReported,
  ReviewRestored,
} from '../domain/events';
export { REVIEWS_STATUSES, type ReviewsStatus } from '../domain/market-status';
export {
  REVIEW_STATUSES,
  SELLER_RATING_REASONS,
  type ReviewStatus,
  type SellerRatingReason,
} from '../domain/rules';
export {
  REVIEWS_CUSTOMER_REVIEW_VIEW,
  REVIEWS_MODERATION_MODERATE,
  REVIEWS_MODERATION_REMOVE,
  REVIEWS_MODERATION_QUEUE,
  REVIEWS_PERMISSIONS,
  REVIEWS_SELLER_VIEW,
  REVIEWS_SETTINGS_MANAGE,
  REVIEWS_SETTINGS_VIEW,
} from './permissions';
export { REVIEWS_STEP_UP_ACTIONS } from './step-up';
export {
  CUSTOMER_REVIEWS_FACADE,
  type AdminCustomerHelpfulVote,
  type AdminCustomerReview,
  type AdminCustomerReviewReport,
  type AdminCustomerReviewsPage,
  type AdminCustomerReviewsRequest,
  type AdminCustomerSellerRating,
  type CustomerReviewsFacade,
  type CustomerReviewsFailure,
  type ReviewReportRole,
} from './customer-reviews.facade';
export {
  MAX_RATING_TOTALS_PAGE,
  MAX_RECENTLY_HELPFUL_PAGE,
  REVIEWS_FACADE,
  type MarketReviewCount,
  type ProductRatingSummary,
  type ProductRatingTotal,
  type ProductRatingTotalsPage,
  type RecentlyHelpfulPage,
  type RecentlyHelpfulReview,
  type ReviewsFacade,
  type ReviewsFacadeFailure,
  type SellerOrderReviewState,
  type SellerRatingSummary,
  type SellerReviewCount,
} from './reviews.facade';
export {
  REVIEWS_WORK_QUEUE_FACADE,
  type ReviewsWorkQueueFacade,
} from './reviews-work-queue.facade';
