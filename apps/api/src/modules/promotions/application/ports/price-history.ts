import type { CallContext, Id, Money, Temporal, TimeSpan } from '@mondapac/shared-kernel';

/** One priced unit: an Offer and one of its Variants (a price belongs to one seller's Offer). */
export interface PricedUnit {
  /** Whose Offer it is: the seller must have been able to sell. */
  readonly sellerId: Id<'Seller'>;
  readonly offerId: Id<'Offer'>;
  readonly variantId: Id<'Variant'>;
}

/** One question of {@link PriceHistory}. */
export interface PriceDaysAsk {
  readonly unit: PricedUnit;
  readonly price: Money;
}

/** What is known of one unit: the days it sold at the price, and the days that could count at all. */
export interface PriceDays {
  readonly days: number;
  /** Only time in these spans is in `days`: when buyers could buy the unit. Ascending and apart. */
  readonly during: readonly TimeSpan[];
}

/**
 * For each ask, in their order: how many whole days of the last `windowDays` days the unit sold at
 * exactly `price`: the fact behind the was-price rule (a struck-through earlier price is shown only
 * if the unit sold at it on at least 28 of the last 90 days; the system decides, a seller cannot
 * type it). Time buyers could not buy the unit (before it was published, switched off, its product
 * paused, out of stock, its shop paused or closed for days, its seller suspended) is not time it sold. `from` is the start of that window. Null when it is not known
 * (never published, no price history, or a read failed); the rule then answers "not eligible" (fail
 * closed). Bound to `catalog`'s `onSaleSpans`, `inventory`'s `inStockSpans`, `sellers`'
 * `sellingSpansOf` and `pricing`'s `daysAtPrice`, one read of each for the whole list.
 */
export interface PriceHistory {
  daysSoldAtPrice(
    context: CallContext,
    asks: readonly PriceDaysAsk[],
    windowDays: number,
    from: Temporal.Instant,
  ): Promise<readonly (PriceDays | null)[]>;
}

export const PRICE_HISTORY = Symbol('PROMOTIONS_PRICE_HISTORY');
