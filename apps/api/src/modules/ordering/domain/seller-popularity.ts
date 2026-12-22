import type { SalesExclusions, SalesOrder } from './offer-sales-ranks';

/**
 * How popular a store is with buyers, as a coarse tier (storefront sellers page, phase 3): pure
 * counting, no I/O. Counted in the same pass as the Offers' sales ranking, from the paid orders of
 * the last 30 days. Only the tier is stored or answered: no order or buyer count, and stores of one
 * tier are not ranked among themselves, so a store's sales cannot be read from its place in a list.
 */

/** The fewest distinct buyer accounts a store needs to have a tier (as for a ranked Offer). */
export const SELLER_POPULARITY_MIN_BUYERS = 3;

/**
 * At most this many orders of one buyer account count for a store (about one a week), so one
 * account cannot lift a store by ordering again and again.
 */
export const SELLER_POPULARITY_ORDERS_PER_BUYER = 4;

/** The counted orders a store needs for tier 2, 3 and 4; tier 1 needs only the minimum of buyers. */
export const SELLER_POPULARITY_TIER_ORDERS = [25, 100, 400] as const;

/** 1 (some sales) to 4 (the most); a store under the minimum of buyers has none. */
export type SellerPopularityTier = 1 | 2 | 3 | 4;

export interface SellerPopularityRow {
  readonly sellerId: string;
  readonly tier: SellerPopularityTier;
}

/**
 * Counts paid orders into store tiers. The same exclusions as the Offers' ranking: a buyer tied to
 * the platform's staff counts for no store, one tied to a seller's team not for that seller. An
 * order counts once per store, however many lines it has. The caller bounds the memory: there is
 * never more than one entry per (Offer, buyer) entry of the ranking counted beside it.
 */
export class SellerPopularityCounter {
  /** Counted orders per buyer account, per seller; held in memory only, never returned. */
  readonly #sellers = new Map<string, Map<string, number>>();

  constructor(private readonly exclusions: SalesExclusions) {}

  add(order: SalesOrder): void {
    if (this.exclusions.staffAccounts.has(order.accountId)) return;
    const tied = this.exclusions.sellerTies.get(order.accountId);
    for (const sellerId of new Set(order.lines.map((line) => line.sellerId))) {
      if (tied?.has(sellerId) === true) continue;
      let buyers = this.#sellers.get(sellerId);
      if (buyers === undefined) {
        buyers = new Map();
        this.#sellers.set(sellerId, buyers);
      }
      const counted = buyers.get(order.accountId) ?? 0;
      if (counted < SELLER_POPULARITY_ORDERS_PER_BUYER) buyers.set(order.accountId, counted + 1);
    }
  }

  /** The stores with a tier, by seller id. */
  tiers(): SellerPopularityRow[] {
    const rows: SellerPopularityRow[] = [];
    for (const [sellerId, buyers] of this.#sellers) {
      if (buyers.size < SELLER_POPULARITY_MIN_BUYERS) continue;
      let orders = 0;
      for (const counted of buyers.values()) orders += counted;
      const above = SELLER_POPULARITY_TIER_ORDERS.filter((needed) => orders >= needed).length;
      rows.push({ sellerId, tier: (above + 1) as SellerPopularityTier });
    }
    return rows.sort((a, b) => (a.sellerId < b.sellerId ? -1 : 1));
  }
}
