import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';

/** One approved seller whose first days are followed (seller sign-up PR 3.4). */
export interface ApprovedSeller {
  readonly sellerId: Id<'Seller'>;
  readonly approvedAt: Temporal.Instant;
}

/**
 * The record of the first days mails (`notifications.seller_first_days`). Every method runs in the
 * open unit of the use case, through the Market-scoped client.
 */
export interface SellerFirstDaysRepository {
  /** Records an approved seller unless it is recorded; true only when it inserted the row. */
  record(market: MarketContext, seller: ApprovedSeller): Promise<boolean>;

  /**
   * Whether the "first product is live" mail may go out for this event: the seller is recorded and
   * no other event has taken it. Read-only.
   */
  firstLiveOpenFor(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    eventId: string,
  ): Promise<boolean>;

  /**
   * Takes the "first product is live" mail for one event. True for the event that took it, also
   * when its delivery is retried; false for every other event, so later or simultaneous products
   * send nothing.
   */
  takeFirstLive(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    eventId: string,
    at: Temporal.Instant,
  ): Promise<boolean>;

  /**
   * One page of the sellers approved in `[approvedFrom, approvedTo)` whose reminder is not taken
   * and whose first product has not gone live, by approval then id, after the `after` row.
   */
  dueReminders(
    market: MarketContext,
    query: {
      readonly approvedFrom: Temporal.Instant;
      readonly approvedTo: Temporal.Instant;
      readonly after: ApprovedSeller | null;
      readonly limit: number;
    },
  ): Promise<readonly ApprovedSeller[]>;

  /** Takes the reminder of one seller; true only for the caller that took it. */
  takeReminder(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    at: Temporal.Instant,
  ): Promise<boolean>;

  /** Deletes up to `limit` rows approved before `cutoff`, oldest first; answers how many. */
  purgeApprovedBefore(
    market: MarketContext,
    cutoff: Temporal.Instant,
    limit: number,
  ): Promise<number>;
}

export const SELLER_FIRST_DAYS_REPOSITORY = Symbol('SELLER_FIRST_DAYS_REPOSITORY');
