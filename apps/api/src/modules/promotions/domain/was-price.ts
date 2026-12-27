import { intersectSpans, Temporal } from '@mondapac/shared-kernel';
import type { Id, TimeSpan } from '@mondapac/shared-kernel';
import type { PromotionRecord } from './promotion';

// The was-price rule (plan decision 10): a struck-through earlier price is shown only if the
// product sold at that price on at least `minDaysAtPrice` of the last `windowDays` days. The
// system measures it; a seller cannot type it. Unknown history is "not eligible" (fail closed).

const DAY_MS = 86_400_000;

export interface WasPriceRule {
  readonly windowDays: number;
  readonly minDaysAtPrice: number;
}

/** `daysAtPrice`: days of the window the product sold at the price; null when unknown. */
export function wasPriceEligible(daysAtPrice: number | null, rule: WasPriceRule): boolean {
  if (daysAtPrice === null || !Number.isInteger(daysAtPrice) || daysAtPrice < 0) return false;
  // More days than the window is a faulty answer, not a stronger one.
  if (daysAtPrice > rule.windowDays) return false;
  return daysAtPrice >= rule.minDaysAtPrice;
}

/** The types whose discount is the price of one unit: while one runs, the unit sold below its price. */
export const UNIT_SALE_TYPES = ['SELLER_SALE', 'FLASH_SALE', 'CO_FUNDED_CAMPAIGN'] as const;

/** What is known of one sale: the record as it is now, and since when it is so (`updatedAt`). */
export type SaleRun = Pick<
  PromotionRecord,
  | 'status'
  | 'testMode'
  | 'startsAt'
  | 'endsAt'
  | 'createdAt'
  | 'updatedAt'
  | 'productIds'
  | 'sellerIds'
>;

/**
 * At most how many days of the given spans (ascending and apart, an open one ends at `now`) one of these sales may have lowered the price of this
 * product. A record tells only what is true since its last change: from then on its status, times
 * and products are exact. What it was before (other products, a pause) is not kept, so a changed
 * sale counts as running for everything from its creation to that change. A part day is a whole
 * one, and a product that is not known counts as covered. So does every
 * product for a sale of a category, a brand or a collection: what was in it earlier is not kept. Never too few: the answer is only ever
 * taken off the days a price was sold at.
 */
export function daysOnSaleAtMost(
  sales: readonly SaleRun[],
  unit: { readonly sellerId: Id<'Seller'>; readonly productId: Id<'Product'> | null },
  during: readonly TimeSpan[],
  now: Temporal.Instant,
): number {
  const high = now.epochMilliseconds;
  const runs: (readonly [number, number])[] = [];
  const add = (start: number, end: number) => {
    if (start < Math.min(end, high)) runs.push([start, Math.min(end, high)]);
  };
  for (const sale of sales) {
    const changed = sale.updatedAt.epochMilliseconds;
    add(sale.createdAt.epochMilliseconds, changed);
    const covers =
      (sale.productIds.length === 0 ||
        unit.productId === null ||
        sale.productIds.includes(unit.productId)) &&
      (sale.sellerIds.length === 0 || sale.sellerIds.includes(unit.sellerId));
    if (sale.status !== 'ACTIVE' || sale.testMode || !covers) continue;
    add(Math.max(changed, sale.startsAt.epochMilliseconds), sale.endsAt?.epochMilliseconds ?? high);
  }
  // The runs joined, ascending and apart, then cut to the spans: the cost is their sum.
  const joined: [number, number][] = [];
  for (const [start, end] of runs.sort((a, b) => a[0] - b[0])) {
    const last = joined.at(-1);
    if (last !== undefined && start <= last[1]) last[1] = Math.max(last[1], end);
    else joined.push([start, end]);
  }
  const instant = (ms: number) => Temporal.Instant.fromEpochMilliseconds(ms);
  const onSale = joined.map(([start, end]) => ({ from: instant(start), to: instant(end) }));
  let covered = 0;
  for (const { from, to } of intersectSpans(onSale, during)) {
    covered += (to?.epochMilliseconds ?? high) - from.epochMilliseconds;
  }
  return Math.ceil(covered / DAY_MS);
}
