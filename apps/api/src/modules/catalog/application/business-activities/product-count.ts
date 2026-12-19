import type { Id, MarketContext } from '@mondapac/shared-kernel';
import {
  CategoryTreeUnavailableError,
  MAX_TREE_NODES,
  type StoredCategoryNode,
} from '../../domain/category-tree';
import type { BusinessActivityState } from '../../domain/business-activity';
import type { BusinessActivityReader } from '../ports/business-activity.reader';
import type { CategoryTreeReader } from '../ports/category-tree.reader';
import { categoryIdsAtOrBelow } from './allowed-category-ids';

/**
 * The published products inside an activity's linked categories (a product counts once), or null
 * when the category tree cannot be built. Runs in the caller's unit.
 */
export async function publishedProductsInScope(
  market: MarketContext,
  deps: {
    readonly treeReader: CategoryTreeReader;
    readonly activityReader: BusinessActivityReader;
  },
  state: Pick<BusinessActivityState, 'categoryIds'>,
): Promise<number | null> {
  let nodes: readonly StoredCategoryNode[];
  try {
    nodes = await deps.treeReader.nodes(market, MAX_TREE_NODES + 1);
    const scope = categoryIdsAtOrBelow(nodes, state.categoryIds as readonly Id<'Category'>[]);
    return await deps.activityReader.publishedProductCount(market, [...scope]);
  } catch (error) {
    if (error instanceof CategoryTreeUnavailableError) return null;
    throw error;
  }
}
