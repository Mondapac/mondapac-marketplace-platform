import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { CategoryPath } from '../../domain/category-difference';

/** A category that can hold products. */
export interface CommissionCategoryNode {
  readonly id: Id<'Category'>;
  readonly path: CategoryPath;
  /** Null while buyers cannot see the category. */
  readonly name: string | null;
}

/** An Offer with the categories it counts in; an empty path: in none. */
export interface CommissionOffer {
  readonly offerId: Id<'Offer'>;
  readonly productId: Id<'Product'>;
  readonly sellerId: Id<'Seller'>;
  readonly path: CategoryPath;
  /** The product's revision that brought it into this category; null: none, or too long ago. */
  readonly categorySince: Id<'ProductRevision'> | null;
  /** The seller itself chose this category with that revision. */
  readonly chosenBySeller: boolean;
}

/**
 * The categories as `catalog` holds them, asked with the caller's context unchanged and never inside a
 * unit. Each throws when catalog cannot answer: a commission is never worked out on a guess.
 */
export interface CommissionCategories {
  /** The path of every Offer; one without a published category is absent. */
  pathsOf(
    context: CallContext,
    offerIds: readonly Id<'Offer'>[],
  ): Promise<ReadonlyMap<Id<'Offer'>, CategoryPath>>;

  /** Every category of the Market, siblings in the admin's order. */
  all(context: CallContext): Promise<readonly CommissionCategoryNode[]>;

  /** The Offers that are not deleted, a page at a time in the order of their ids; as the system. */
  offersAfter(
    context: CallContext,
    after: Id<'Offer'> | null,
  ): Promise<{ readonly offers: readonly CommissionOffer[]; readonly next: Id<'Offer'> | null }>;
}

export const COMMISSION_CATEGORIES = Symbol('COMMISSION_CATEGORIES');
