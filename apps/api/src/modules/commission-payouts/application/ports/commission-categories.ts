import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { CategoryPath } from '../../domain/category-difference';

/** A category that can hold products. */
export interface CommissionCategoryNode {
  readonly id: Id<'Category'>;
  readonly path: CategoryPath;
  /** Null while buyers cannot see the category. */
  readonly name: string | null;
}

/**
 * The categories as `catalog` holds them, asked with the caller's context unchanged and never inside a
 * unit. Both throw when catalog cannot answer: a commission is never worked out on a guess.
 */
export interface CommissionCategories {
  /** The path of every Offer; one without a published category is absent. */
  pathsOf(
    context: CallContext,
    offerIds: readonly Id<'Offer'>[],
  ): Promise<ReadonlyMap<Id<'Offer'>, CategoryPath>>;

  /** Every category of the Market, siblings in the admin's order. */
  all(context: CallContext): Promise<readonly CommissionCategoryNode[]>;
}

export const COMMISSION_CATEGORIES = Symbol('COMMISSION_CATEGORIES');
