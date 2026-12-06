import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';

/** What a buyer was last told about one review's helpful votes (reviews v2 phase 5b). */
export interface ReviewHelpfulNotified {
  readonly count: number;
  readonly at: Temporal.Instant;
}

/**
 * The record of "your review was marked helpful" notices (`notifications.review_helpful_notices`).
 * Every method runs in the open unit of the use case, through the Market-scoped client.
 */
export interface ReviewHelpfulNoticeRepository {
  /** What was last told for each of these reviews; a review never told is absent. */
  notified(
    market: MarketContext,
    reviewIds: readonly Id<'ProductReview'>[],
  ): Promise<ReadonlyMap<Id<'ProductReview'>, ReviewHelpfulNotified>>;

  /**
   * Records that the buyer was told `count` at `at`, unless a later run already told this count
   * or more since `notBefore` (another run raced it). True only when this call recorded it.
   */
  record(
    market: MarketContext,
    reviewId: Id<'ProductReview'>,
    count: number,
    at: Temporal.Instant,
    notBefore: Temporal.Instant,
  ): Promise<boolean>;
}

export const REVIEW_HELPFUL_NOTICE_REPOSITORY = Symbol('REVIEW_HELPFUL_NOTICE_REPOSITORY');
