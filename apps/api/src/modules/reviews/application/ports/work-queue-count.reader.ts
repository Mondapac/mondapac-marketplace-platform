import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { WorkQueueCount } from '../../../../platform/work-queue/work-queue-count';

export const REVIEWS_WORK_QUEUE_COUNT_READER = Symbol('REVIEWS_WORK_QUEUE_COUNT_READER');

/**
 * The counts behind the dashboard's reviews queues (dashboards upgrade, phase 1, seller tasks):
 * indexed counts, never a page read and counted.
 */
export interface ReviewsWorkQueueCountReader {
  /**
   * The seller's own published reviews without a published reply of the seller: the `unanswered`
   * view of the seller Reviews list (review queue). Overdue: published before `staleBefore`;
   * `oldestAt` the earliest publication.
   */
  sellerUnanswered(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    staleBefore: Temporal.Instant,
  ): Promise<WorkQueueCount>;

  /**
   * The reviews held for a moderator (the moderation queue's Held tab; today queue), without those
   * {@link moderationDisputed} counts. Overdue: held
   * since before `staleBefore` (by the review's creation); `oldestAt` the earliest.
   */
  moderationHeld(market: MarketContext, staleBefore: Temporal.Instant): Promise<WorkQueueCount>;

  /**
   * The reviews with at least one open report (the Reported tab; today queue), without those
   * {@link moderationDisputed} counts. Counted once per review. Overdue: the review's oldest open report is from before `staleBefore`.
   */
  moderationReported(market: MarketContext, staleBefore: Temporal.Instant): Promise<WorkQueueCount>;

  /**
   * The reviews a shop's dispute of an illness keeps hidden until a moderator has checked them.
   * Overdue: the check was due before `now`; `oldestAt` when the first of them was hidden.
   */
  moderationDisputed(market: MarketContext, now: Temporal.Instant): Promise<WorkQueueCount>;
}
