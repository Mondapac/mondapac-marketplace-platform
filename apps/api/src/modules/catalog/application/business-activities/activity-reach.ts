import type { Id, MarketContext } from '@mondapac/shared-kernel';
import {
  CategoryTreeUnavailableError,
  MAX_TREE_NODES,
  liveCategoryTree,
  type LiveCategory,
  type StoredCategoryNode,
} from '../../domain/category-tree';
import type { CatalogMarketPolicy } from '../ports/catalog-market-policy';
import type { CategoryTreeReader } from '../ports/category-tree.reader';
import { categoryIdsAtOrBelow } from './allowed-category-ids';

// The reach of a business activity (business activities v2, phase 2): what a seller with the
// activity can pick, counted the way the activity page shows it. The scope is the same helper the
// picker, the propose path, the platform-product search and the Offer checks use
// (`categoryIdsAtOrBelow`), so the preview never differs from what the seller gets.

/** The tree as the activity page needs it: stored nodes for the scope, live ones for names. */
export interface ActivityTree {
  readonly nodes: readonly StoredCategoryNode[];
  readonly live: readonly LiveCategory[];
}

/** Reads the Market's tree in the caller's unit; null when it cannot be built (fail closed). */
export async function activityTreeOf(
  market: MarketContext,
  deps: {
    readonly treeReader: Pick<CategoryTreeReader, 'nodes'>;
    readonly policy: Pick<CatalogMarketPolicy, 'locales'>;
  },
): Promise<ActivityTree | null> {
  const nodes = await deps.treeReader.nodes(market, MAX_TREE_NODES + 1);
  try {
    return { nodes, live: liveCategoryTree(nodes, deps.policy.locales(market).default) };
  } catch (error) {
    if (error instanceof CategoryTreeUnavailableError) return null;
    throw error;
  }
}

/** The scope of a set of linked branches (throws when the tree cannot be built). */
export const scopeOf = (
  tree: ActivityTree,
  linkedIds: readonly Id<'Category'>[],
): ReadonlySet<Id<'Category'>> => categoryIdsAtOrBelow(tree.nodes, linkedIds);

/** How many live categories of a scope sit on each level: 0, 1, and 2 or deeper. */
export interface LevelCounts {
  readonly departments: number;
  readonly categories: number;
  readonly productCategories: number;
}

/**
 * Counts the live categories of `scope` by level. A department (level 1 of the admin's tree,
 * depth 0) counts when the scope reaches it or any category under it, so a branch picked on
 * level 2 still names its department.
 */
export function levelCountsOf(tree: ActivityTree, scope: ReadonlySet<Id<'Category'>>): LevelCounts {
  const byId = new Map(tree.live.map((category) => [category.id, category]));
  const departments = new Set<Id<'Category'>>();
  let categories = 0;
  let productCategories = 0;
  for (const category of tree.live) {
    if (!scope.has(category.id)) continue;
    if (category.depth === 1) categories += 1;
    else if (category.depth >= 2) productCategories += 1;
    let top: LiveCategory = category;
    for (let steps = 0; top.parentId !== null && steps < tree.live.length; steps += 1) {
      const parent = byId.get(top.parentId);
      if (parent === undefined) break;
      top = parent;
    }
    departments.add(top.id);
  }
  return { departments: departments.size, categories, productCategories };
}
