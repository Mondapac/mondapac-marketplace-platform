// The category tree of a Market's blog (blog upgrade PR 1.1): two levels (a top-level category and
// its subcategories), a "Shown on site" switch with the parent rule, merge through a successor
// pointer (one step) and archive. Pure rules: the use cases read the categories, ask these
// functions and write; the database holds the same tree rules in a trigger.

/** The facts of a category these rules read. */
export interface TreeCategory {
  readonly id: string;
  readonly parentId: string | null;
  readonly shown: boolean;
  readonly mergedIntoId: string | null;
  readonly archivedAt: unknown;
}

export type CategoryState = 'active' | 'merged' | 'archived';

export const stateOf = (category: TreeCategory): CategoryState =>
  category.mergedIntoId !== null ? 'merged' : category.archivedAt !== null ? 'archived' : 'active';

export const isActive = (category: TreeCategory): boolean => stateOf(category) === 'active';

/**
 * Whether a category is on the site: active, its own switch on and, for a subcategory, its parent
 * active and switched on too. Hiding a parent takes its subcategories off the site without changing
 * their own switches. The site, the sitemap, the breadcrumb and the editor's picker all read this.
 */
export function shownOnSite(
  category: TreeCategory,
  byId: ReadonlyMap<string, TreeCategory>,
): boolean {
  if (!isActive(category) || !category.shown) return false;
  if (category.parentId === null) return true;
  const parent = byId.get(category.parentId);
  return parent !== undefined && isActive(parent) && parent.shown;
}

/** True when the category's own switch is on but its parent's switch takes it off the site. */
export function hiddenByParent(
  category: TreeCategory,
  byId: ReadonlyMap<string, TreeCategory>,
): boolean {
  if (!isActive(category) || !category.shown || category.parentId === null) return false;
  return !shownOnSite(category, byId);
}

/** The category a post of `id` shows under: the merge target when it was merged (one step). */
export function finalCategoryId(
  id: string,
  byId: ReadonlyMap<string, TreeCategory>,
): string | null {
  const category = byId.get(id);
  if (category === undefined) return null;
  return category.mergedIntoId ?? category.id;
}

/** The active subcategories of a category. */
export const activeChildrenOf = (
  id: string,
  categories: readonly TreeCategory[],
): readonly TreeCategory[] => categories.filter((c) => c.parentId === id && isActive(c));

/**
 * Why `category` cannot sit under `parentId` (null: top level), or null when it can. Two levels:
 * the parent is an active top-level category other than itself, and a category with active
 * subcategories stays top-level.
 */
export function placementProblem(
  category: TreeCategory,
  parentId: string | null,
  categories: readonly TreeCategory[],
): 'parent-not-found' | 'depth' | null {
  if (parentId === null) return null;
  const parent = categories.find((c) => c.id === parentId);
  if (parent === undefined || parent.id === category.id || !isActive(parent)) {
    return 'parent-not-found';
  }
  if (parent.parentId !== null) return 'depth';
  if (activeChildrenOf(category.id, categories).length > 0) return 'depth';
  return null;
}

/** The facts of one post the counts read: the category of its live and of its open version. */
export interface CategoryUse {
  readonly postId: string;
  /** The category of the live version; null when it has none or no category. */
  readonly live: string | null;
  /** True while the post is published (on the site). */
  readonly published: boolean;
  /** The category of the open (draft or in-review) version; null when none. */
  readonly open: string | null;
}

export interface CategoryCounts {
  /** Distinct published posts whose live version is in the category's set. */
  readonly live: number;
  /** Distinct posts (archived ones left out) whose live or open version is in the set. */
  readonly all: number;
  /** The same two counts with the active subcategories' sets added (a top-level category). */
  readonly liveWithSubcategories: number;
  readonly allWithSubcategories: number;
}

/**
 * The sets of every category: `setOf` is itself and every category merged into it (a merged
 * category holds only itself); `treeOf` adds the sets of its active subcategories.
 */
function categorySets(categories: readonly TreeCategory[]): {
  readonly setOf: ReadonlyMap<string, ReadonlySet<string>>;
  readonly treeOf: ReadonlyMap<string, ReadonlySet<string>>;
} {
  const setOf = new Map<string, Set<string>>();
  for (const category of categories) setOf.set(category.id, new Set([category.id]));
  for (const category of categories) {
    if (category.mergedIntoId !== null) setOf.get(category.mergedIntoId)?.add(category.id);
  }
  const treeOf = new Map<string, Set<string>>();
  for (const category of categories) {
    const tree = new Set(setOf.get(category.id));
    for (const child of activeChildrenOf(category.id, categories)) {
      for (const id of setOf.get(child.id) ?? []) tree.add(id);
    }
    treeOf.set(category.id, tree);
  }
  return { setOf, treeOf };
}

/**
 * The categories a filter on `id` matches (the admin posts list, PR 1.3): the same set as the
 * `allWithSubcategories` count, so the list shows exactly the posts the count counts. A category
 * the Market does not have matches only itself (no post).
 */
export function categoryFilterSet(
  id: string,
  categories: readonly TreeCategory[],
): readonly string[] {
  const tree = categorySets(categories).treeOf.get(id);
  return tree === undefined ? [id] : [...tree];
}

/**
 * The tags a tag filter matches: the tag and every tag merged into it (one step; blog upgrade
 * PR 1.2), so a post whose version still carries a merged tag is found under its target.
 */
export function tagFilterSet(
  id: string,
  tags: readonly { readonly id: string; readonly mergedIntoId: string | null }[],
): readonly string[] {
  return [id, ...tags.filter((tag) => tag.mergedIntoId === id).map((tag) => tag.id)];
}

/**
 * The post counts of every category. The set of a category is itself and every category merged
 * into it; a merged category counts only its own posts. A post is counted once per category even
 * when two categories of one set hold it (distinct). Archived posts are not in `uses`.
 */
export function countCategories(
  categories: readonly TreeCategory[],
  uses: readonly CategoryUse[],
): ReadonlyMap<string, CategoryCounts> {
  const { setOf, treeOf } = categorySets(categories);
  const count = (members: ReadonlySet<string>) => {
    let live = 0;
    let all = 0;
    for (const use of uses) {
      const inLive = use.live !== null && members.has(use.live);
      const inOpen = use.open !== null && members.has(use.open);
      if (inLive && use.published) live += 1;
      if (inLive || inOpen) all += 1;
    }
    return { live, all };
  };
  const counts = new Map<string, CategoryCounts>();
  for (const category of categories) {
    const own = count(setOf.get(category.id)!);
    const tree = count(treeOf.get(category.id)!);
    counts.set(category.id, {
      live: own.live,
      all: own.all,
      liveWithSubcategories: tree.live,
      allWithSubcategories: tree.all,
    });
  }
  return counts;
}

/**
 * Why `sourceIds` cannot be merged into `targetId`, or null. The target is active and not one of
 * the sources nor a subcategory of one; each source is active. A source with active subcategories
 * hands them to the target, so the target must then be top-level.
 */
export function mergeProblem(
  targetId: string,
  sourceIds: readonly string[],
  categories: readonly TreeCategory[],
):
  | { readonly path: string; readonly code: 'not-found' | 'not-active' | 'same' | 'subcategory' }
  | { readonly path: ''; readonly code: 'depth' }
  | null {
  const byId = new Map(categories.map((c) => [c.id, c]));
  const target = byId.get(targetId);
  if (target === undefined) return { path: 'targetId', code: 'not-found' };
  if (!isActive(target)) return { path: 'targetId', code: 'not-active' };
  for (const [index, id] of sourceIds.entries()) {
    const path = `sourceIds[${index}]`;
    const source = byId.get(id);
    if (source === undefined) return { path, code: 'not-found' };
    if (id === targetId) return { path, code: 'same' };
    if (!isActive(source)) return { path, code: 'not-active' };
    if (target.parentId === id) return { path: 'targetId', code: 'subcategory' };
  }
  const handsChildren = sourceIds.some((id) =>
    activeChildrenOf(id, categories).some((child) => child.id !== targetId),
  );
  if (handsChildren && target.parentId !== null) return { path: '', code: 'depth' };
  return null;
}
