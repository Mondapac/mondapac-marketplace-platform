import type { Money, Temporal } from '@mondapac/shared-kernel';
import type { CountedOrder } from './counted-order';

/** Purchases delivered with `since <= deliveredAt < until`. */
export interface CountingWindow {
  readonly since: Temporal.Instant;
  readonly until: Temporal.Instant;
}

/**
 * The last `days` calendar days of the program's zone, the day of `at` included: from the start of
 * the first day up to `at`. Whole local days, so a day of 23 or 25 hours is still one day. A
 * purchase made on day D is therefore in every window that ends on D or on one of the `days - 1`
 * days after it.
 */
export function countingWindow(at: Temporal.Instant, days: number, zone: string): CountingWindow {
  if (!Number.isSafeInteger(days) || days < 1) throw new RangeError('days must be 1 or more');
  const first = at
    .toZonedDateTimeISO(zone)
    .toPlainDate()
    .subtract({ days: days - 1 });
  return { since: first.toZonedDateTime(zone).toInstant(), until: at };
}

export interface PurchaseSum {
  /** What the buyer paid for goods and kept, in minor units of the asked currency. */
  readonly spend: bigint;
  /** Orders (not seller orders) that reached the minimum inside the window. */
  readonly orders: number;
}

export interface PurchaseTotals {
  /** What counts to reach a level or to keep it for another period: every refund is taken out. */
  readonly earned: PurchaseSum;
  /**
   * What counts for a level the buyer already holds: refunds for a fault of the seller or the
   * delivery are left in, so they never take a level away.
   */
  readonly holding: PurchaseSum;
}

/**
 * The totals of one buyer in a window. `rows` must hold every delivered part of each order that
 * has a part in the window, also the parts outside it: an order counts once, at the delivery that
 * brings its delivered parts to `minimumOrder` together, so an order that reached it before the
 * window is not counted again by a later part. Rows in another currency are left out.
 */
export function purchaseTotals(
  rows: readonly CountedOrder[],
  window: CountingWindow,
  minimumOrder: Money,
): PurchaseTotals {
  const parts = rows
    .filter((row) => row.currency === minimumOrder.currency)
    .sort((a, b) => a.deliveredAt.epochMilliseconds - b.deliveredAt.epochMilliseconds);
  const sum = (netOf: (row: CountedOrder) => bigint): PurchaseSum => {
    let spend = 0n;
    let orders = 0;
    const running = new Map<string, bigint>();
    for (const row of parts) {
      const at = row.deliveredAt.epochMilliseconds;
      const inside = at >= window.since.epochMilliseconds && at < window.until.epochMilliseconds;
      const net = netOf(row);
      if (inside) spend += net;
      const before = running.get(row.orderId) ?? 0n;
      const after = before + net;
      running.set(row.orderId, after);
      const reached = (amount: bigint) => amount > 0n && amount >= minimumOrder.amount;
      // Parts after `until` come last, so they never change what is counted inside.
      if (inside && !reached(before) && reached(after)) orders += 1;
    }
    return { spend, orders };
  };
  return {
    earned: sum((row) => row.paidGoods - row.refundedGoods),
    holding: sum((row) => row.paidGoods - row.refundedGoods + row.refundKeptForLevel),
  };
}
