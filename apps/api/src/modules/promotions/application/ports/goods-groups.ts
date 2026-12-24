import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { Known } from './customer-facts';

/** The categories (with the ones above them) and the brand of one product. */
export interface CatalogGroups {
  readonly categoryIds: readonly string[];
  readonly brandIds: readonly string[];
}

/**
 * Which goods a category, a brand or a collection stands for (marketing plan PR 2.1). `catalog`
 * owns categories and brands, `storefront` the hand-picked showcases. Called before any unit
 * opens, with the caller's context unchanged; what cannot be read is unknown, and a promotion that
 * needs it does not apply (fail closed).
 */
export interface GoodsGroups {
  /** The groups of each product; one that is missing is in none. */
  catalogGroups(
    context: CallContext,
    productIds: readonly Id<'Product'>[],
  ): Promise<Known<ReadonlyMap<string, CatalogGroups>>>;
  /** The products of each collection; one that is not a published hand-picked showcase is missing. */
  collections(
    context: CallContext,
    collectionIds: readonly Id<'StorefrontShowcase'>[],
  ): Promise<Known<ReadonlyMap<string, readonly string[]>>>;
}

export const GOODS_GROUPS = Symbol('PROMOTIONS_GOODS_GROUPS');
