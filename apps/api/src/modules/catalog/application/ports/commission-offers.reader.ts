import type { Id, MarketContext } from '@mondapac/shared-kernel';

/** An Offer with the primary platform category of its product's PUBLISHED revision. */
export interface CommissionOfferRow {
  readonly offerId: Id<'Offer'>;
  readonly productId: Id<'Product'>;
  readonly sellerId: Id<'Seller'>;
  /** Null: the product has no published revision, or that one no primary category. */
  readonly categoryId: Id<'Category'> | null;
  /**
   * The published revision that brought the product into this category, however often it was edited since;
   * categories merged with each other count as one. Null: none, or too long ago to look for.
   */
  readonly categorySince: Id<'ProductRevision'> | null;
  /** The seller itself wrote that revision, and the category is still the one it named. */
  readonly chosenBySeller: boolean;
}

/** The Offers that are not deleted, in the order of their ids. Runs in a read-only unit. */
export interface CommissionOffersReader {
  page(
    market: MarketContext,
    after: Id<'Offer'> | null,
    limit: number,
  ): Promise<readonly CommissionOfferRow[]>;
}

export const COMMISSION_OFFERS_READER = Symbol('COMMISSION_OFFERS_READER');
