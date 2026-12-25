import type { Id, MarketContext } from '@mondapac/shared-kernel';

import type { ProductGroups } from '../../contracts/catalog.facade';

export type { ProductGroups };

/**
 * The read behind `productGroups`: per requested product of the Market that is published, the
 * categories of its published revision with every category above them and its brand, each with the
 * ones merged into it. An unknown product, another Market's and one that is not published are
 * absent. Runs in a read-only unit. Throws `CategoryPathsUnavailableError` when the tree cannot be
 * followed.
 */
export interface ProductGroupsReader {
  read(
    market: MarketContext,
    productIds: readonly Id<'Product'>[],
  ): Promise<ReadonlyMap<Id<'Product'>, ProductGroups>>;
}

export const PRODUCT_GROUPS_READER = Symbol('PRODUCT_GROUPS_READER');
