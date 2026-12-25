import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { OrderDiscountFacts } from '../../contracts/ordering-reporting.facade';

/** One buyer of a group: whether another order of theirs was paid in time is all that leaves. */
export interface RepeatBuyersPage {
  readonly buyers: number;
  readonly boughtAgain: number;
  /** The cursor of the next page; null on the last. */
  readonly next: { readonly at: Temporal.Instant; readonly accountId: string } | null;
}

/**
 * The reads behind Analytics > Marketing (marketing plan PR 0.8). Each runs in a read-only unit,
 * scoped to the Market.
 */
export interface OrderDiscountsReader {
  /** The orders among the ids, by order id; the others are absent. */
  factsOf(
    market: MarketContext,
    orderIds: readonly Id<'Order'>[],
  ): Promise<readonly OrderDiscountFacts[]>;

  /**
   * One page of the buyers whose first order was paid in the window, oldest first, and how many of
   * them had another order paid within `withinHours` of that first one.
   */
  repeatBuyers(
    market: MarketContext,
    window: { readonly from: Temporal.Instant; readonly to: Temporal.Instant },
    withinHours: number,
    after: RepeatBuyersPage['next'],
    limit: number,
  ): Promise<RepeatBuyersPage>;
}

export const ORDER_DISCOUNTS_READER = Symbol('ORDER_DISCOUNTS_READER');
