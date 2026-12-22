import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { ProductPairRow } from '../../domain/product-pairs';

/**
 * The store behind "bought together" per product (related products phase 1,
 * `ordering.product_pairs`). Every method runs in the caller's unit through the Market-scoped
 * client; `replacePairs` needs a read-write unit, `partnersOf` a read-only one. The orders are read
 * through the sales ranking's `paidOrders` (same paid lines, same cancelled-part rule).
 */
export interface ProductPairStore {
  /**
   * Replaces all of the Market's product pairs with `rows` (already both directions and capped per
   * product), stamped `computedAt`: delete and insert in the caller's one unit, so a reader sees
   * the old table or the new one. Returns the rows stored. The scheduler's advisory lock lets one
   * run per job and Market at a time.
   */
  replacePairs(
    market: MarketContext,
    rows: readonly ProductPairRow[],
    computedAt: Temporal.Instant,
  ): Promise<number>;

  /** The products paired with `productId`, most buyers first, ties by product id, at most `limit`. */
  partnersOf(
    market: MarketContext,
    productId: Id<'Product'>,
    limit: number,
  ): Promise<readonly Id<'Product'>[]>;
}

export const PRODUCT_PAIR_STORE = Symbol('PRODUCT_PAIR_STORE');
