import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';

/** The two "How was your order?" mails of one delivered seller order (reviews v2 phase 5). */
export type ReviewRequestStage = 1 | 2;

/** One delivered seller order whose buyer may get the review request mail. */
export interface ReviewRequest {
  readonly sellerOrderId: Id<'SellerOrder'>;
  readonly accountId: Id<'Account'>;
  readonly deliveredAt: Temporal.Instant;
}

/**
 * The record of review request mails (`notifications.review_requests`). Every method runs in the
 * open unit of the use case, through the Market-scoped client.
 */
export interface ReviewRequestRepository {
  /** Records a delivered seller order unless it is recorded; true only when it inserted the row. */
  record(market: MarketContext, request: ReviewRequest, at: Temporal.Instant): Promise<boolean>;

  /**
   * One page of the requests whose `stage` is still due, delivered in `[deliveredFrom,
   * deliveredTo)`, by delivery instant then seller order id, after the `after` row. `accountIds`
   * narrows the read to those buyers (the `test` mode). Read-only.
   */
  due(
    market: MarketContext,
    query: {
      readonly stage: ReviewRequestStage;
      readonly deliveredFrom: Temporal.Instant;
      readonly deliveredTo: Temporal.Instant;
      readonly after: ReviewRequest | null;
      readonly limit: number;
      readonly accountIds?: readonly Id<'Account'>[];
    },
  ): Promise<readonly ReviewRequest[]>;

  /**
   * Takes the stage of one seller order for sending: sets its instant unless set. True only for
   * the caller that set it, so overlapping runs send a stage once.
   */
  take(
    market: MarketContext,
    sellerOrderId: Id<'SellerOrder'>,
    stage: ReviewRequestStage,
    at: Temporal.Instant,
  ): Promise<boolean>;

  /** Deletes up to `limit` rows delivered before `cutoff`, oldest first; answers how many. */
  purgeDeliveredBefore(
    market: MarketContext,
    cutoff: Temporal.Instant,
    limit: number,
  ): Promise<number>;
}

export const REVIEW_REQUEST_REPOSITORY = Symbol('REVIEW_REQUEST_REPOSITORY');
