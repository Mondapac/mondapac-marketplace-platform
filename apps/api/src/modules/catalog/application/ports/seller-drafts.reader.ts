import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { SellerProductDraftWork } from '../../contracts/catalog-seller-drafts.facade';

/** Reads of the purge of abandoned seller applications (seller sign-up PR 0.6b), in the open unit. */
export interface SellerDraftsReader {
  /** The caller bounds the list; a seller without a product or an Offer is absent. */
  workOf(
    market: MarketContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<Id<'Seller'>, SellerProductDraftWork>>;

  /** The ids of the seller's own products of every status, by id, after `after`. */
  productsOf(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    after: Id<'Product'> | null,
    limit: number,
  ): Promise<readonly Id<'Product'>[]>;
}

export const SELLER_DRAFTS_READER = Symbol('SELLER_DRAFTS_READER');
