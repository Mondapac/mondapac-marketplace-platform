/**
 * The anti-hoarding alerts of inventory design 5.4 (Hassan, Q-S2). Both are structured warning
 * logs only: they never refuse a reservation. Pure rules, no storage and no clock.
 */

/** Alert (a): one line takes at least this share of the stock sellable before it... */
export const LARGE_SHARE_PERCENT = 50;
/** ...and at least this many units (a small stock is not a signal). */
export const LARGE_SHARE_MIN_UNITS = 5;
/** Alert (b): this many RELEASED or EXPIRED reservations of one item... */
export const REPEAT_RELEASE_COUNT = 3;
/** ...within this many hours. */
export const REPEAT_RELEASE_HOURS = 24;

/**
 * Alert (a) `inventory.reserve.large-share`: the line asks for at least 50% of what was sellable
 * before the reservation, and at least 5 units. `sellableBefore` is the sellable of the sell unit
 * under the stock lock, before this reservation takes its units.
 */
export function isLargeShare(quantity: number, sellableBefore: number): boolean {
  return (
    quantity >= LARGE_SHARE_MIN_UNITS &&
    sellableBefore > 0 &&
    quantity * 100 >= sellableBefore * LARGE_SHARE_PERCENT
  );
}

/**
 * Alert (b) `inventory.reserve.repeat-release`: the holder already has 3 or more earlier
 * reservations of the same sell unit that ended RELEASED or EXPIRED in the last 24 hours.
 */
export function isRepeatRelease(earlierAbandonedCount: number): boolean {
  return earlierAbandonedCount >= REPEAT_RELEASE_COUNT;
}
