import type { CallContext, Id, Money } from '@mondapac/shared-kernel';

/** One priced unit: an Offer and one of its Variants (a price belongs to one seller's Offer). */
export interface PricedUnit {
  readonly offerId: Id<'Offer'>;
  readonly variantId: Id<'Variant'>;
}

/** One question of {@link PriceHistory}. */
export interface PriceDaysAsk {
  readonly unit: PricedUnit;
  readonly price: Money;
}

/**
 * For each ask, in their order: how many whole days of the last `windowDays` days the unit sold at
 * exactly `price`: the fact behind the was-price rule (a struck-through earlier price is shown only
 * if the unit sold at it on at least 28 of the last 90 days; the system decides, a seller cannot
 * type it). A day before buyers could see the unit is not a day it sold. Null when it is not known
 * (never published, no price history, or a read failed); the rule then answers "not eligible" (fail
 * closed). Bound to `catalog`'s publication time and `pricing`'s `daysAtPrice`, one read of each for
 * the whole list.
 */
export interface PriceHistory {
  daysSoldAtPrice(
    context: CallContext,
    asks: readonly PriceDaysAsk[],
    windowDays: number,
  ): Promise<readonly (number | null)[]>;
}

export const PRICE_HISTORY = Symbol('PROMOTIONS_PRICE_HISTORY');
