import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';

/**
 * The read behind `sellersWithProducts`: which of the given sellers have a product of their own or
 * an Offer in the Market, in any state but discarded or deleted. Runs in a read-only unit.
 */
export interface SellersWithProductsReader {
  read(
    market: MarketContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlySet<Id<'Seller'>>>;
  /** When the first Offer of each seller went on sale, whatever became of it; else absent. */
  firstOnSale(
    market: MarketContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<Id<'Seller'>, Temporal.Instant>>;
}

export const SELLERS_WITH_PRODUCTS_READER = Symbol('SELLERS_WITH_PRODUCTS_READER');
