// What the buyer site reads of the category tree and the tags (blog upgrade PR 4.2). Pure rules over
// the records the public reads load: merge sets, the parent rule, old addresses and distinct counts.
// The admin rules of the same tree are in taxonomy-tree.ts and tags.ts; the site never sees a
// merged, archived or hidden category, nor a merged or hidden tag, under its own name.

import { shownOnSite } from './taxonomy-tree';
import type { TreeCategory } from './taxonomy-tree';

/** The facts of a tag these rules read. */
export interface SiteTag {
  readonly id: string;
  readonly hidden: boolean;
  readonly mergedIntoId: string | null;
}

/**
 * Where an address of a category (or a tag) leads on the site: the page itself, a permanent move to
 * the page of another one (a merged one's target, or the owner of an old slug), or nothing (404).
 */
export type SiteAddress<T> =
  | { readonly kind: 'page'; readonly item: T }
  | { readonly kind: 'redirect'; readonly item: T }
  | null;

/**
 * The category a post shows under on the site: its category, or the merge target when it was merged
 * (one step), and only while that one is on the site (active, shown, its parent too). Null: the post
 * shows with no category (archived, hidden, hidden by its parent, unknown or none).
 */
export function siteCategoryId<C extends TreeCategory>(
  id: string | null,
  byId: ReadonlyMap<string, C>,
): string | null {
  if (id === null) return null;
  const own = byId.get(id);
  if (own === undefined) return null;
  const final = own.mergedIntoId === null ? own : byId.get(own.mergedIntoId);
  return final !== undefined && shownOnSite(final, byId) ? final.id : null;
}

/**
 * Where a category address leads. `bySlug` is the category whose current slug it is; `byOldSlug` the
 * category an old slug belongs to (only looked at when `bySlug` is null). A category on the site
 * answers its page under its current slug; a merged category, or an old slug, moves to the final
 * category when that one is on the site. Hidden, hidden by the parent, archived: nothing.
 */
export function categoryAddress<C extends TreeCategory>(
  bySlug: C | null,
  byOldSlug: C | null,
  byId: ReadonlyMap<string, C>,
): SiteAddress<C> {
  const found = bySlug ?? byOldSlug;
  if (found === null) return null;
  const finalId = siteCategoryId(found.id, byId);
  if (finalId === null) return null;
  const final = byId.get(finalId)!;
  return bySlug !== null && final.id === bySlug.id
    ? { kind: 'page', item: final }
    : { kind: 'redirect', item: final };
}

/**
 * The categories whose posts a category page (and the list filter) shows: the category and every
 * category merged into it, and the same for each of its subcategories that is on the site. A hidden
 * subcategory's posts stay on the site (in the full list) but not under the parent's page.
 */
export function siteCategorySet<C extends TreeCategory>(
  id: string,
  categories: readonly C[],
): ReadonlySet<string> {
  const byId = new Map<string, C>(categories.map((c) => [c.id, c]));
  const heads = new Set<string>([id]);
  for (const c of categories) {
    if (c.parentId === id && shownOnSite(c, byId)) heads.add(c.id);
  }
  const set = new Set<string>(heads);
  for (const c of categories) {
    if (c.mergedIntoId !== null && heads.has(c.mergedIntoId)) set.add(c.id);
  }
  return set;
}

/** The tag a post's tag shows as on the site: itself or its merge target; null when hidden. */
export function siteTagId<T extends SiteTag>(
  id: string,
  byId: ReadonlyMap<string, T>,
): string | null {
  const own = byId.get(id);
  if (own === undefined) return null;
  const final = own.mergedIntoId === null ? own : byId.get(own.mergedIntoId);
  if (final === undefined || final.mergedIntoId !== null || final.hidden) return null;
  return final.id;
}

/** A post's tags as the site shows them: each through its merge target, hidden ones left out, once. */
export function siteTagIds<T extends SiteTag>(
  ids: readonly string[],
  byId: ReadonlyMap<string, T>,
): readonly string[] {
  const out: string[] = [];
  for (const id of ids) {
    const final = siteTagId(id, byId);
    if (final !== null && !out.includes(final)) out.push(final);
  }
  return out;
}

/** Where a tag address leads, as {@link categoryAddress}: hidden tags have no page. */
export function tagAddress<T extends SiteTag>(
  bySlug: T | null,
  byOldSlug: T | null,
  byId: ReadonlyMap<string, T>,
): SiteAddress<T> {
  const found = bySlug ?? byOldSlug;
  if (found === null) return null;
  const finalId = siteTagId(found.id, byId);
  if (finalId === null) return null;
  const final = byId.get(finalId)!;
  return bySlug !== null && final.id === bySlug.id
    ? { kind: 'page', item: final }
    : { kind: 'redirect', item: final };
}

/** One post on the site: the category and tags of its live version. */
export interface SiteUse {
  readonly postId: string;
  readonly categoryId: string | null;
  readonly tagIds: readonly string[];
}

export interface SiteCategoryCount {
  /** Distinct live posts in the category and the categories merged into it. */
  readonly posts: number;
  /** The same with the sets of its subcategories that are on the site (the category page). */
  readonly postsWithSubcategories: number;
}

/** The live post counts of every category on the site, distinct posts. */
export function countSiteCategories<C extends TreeCategory>(
  categories: readonly C[],
  uses: readonly SiteUse[],
): ReadonlyMap<string, SiteCategoryCount> {
  const byId = new Map<string, C>(categories.map((c) => [c.id, c]));
  const counts = new Map<string, SiteCategoryCount>();
  for (const category of categories) {
    if (!shownOnSite(category, byId)) continue;
    const own = new Set<string>([category.id]);
    for (const c of categories) if (c.mergedIntoId === category.id) own.add(c.id);
    const tree = siteCategorySet(category.id, categories);
    const posts = new Set<string>();
    const withSubs = new Set<string>();
    for (const use of uses) {
      if (use.categoryId === null) continue;
      if (own.has(use.categoryId)) posts.add(use.postId);
      if (tree.has(use.categoryId)) withSubs.add(use.postId);
    }
    counts.set(category.id, { posts: posts.size, postsWithSubcategories: withSubs.size });
  }
  return counts;
}

/** The live post counts of every tag on the site: distinct posts holding a tag of its merge set. */
export function countSiteTags<T extends SiteTag>(
  tags: readonly T[],
  uses: readonly SiteUse[],
): ReadonlyMap<string, number> {
  const byId = new Map<string, T>(tags.map((t) => [t.id, t]));
  const posts = new Map<string, Set<string>>();
  for (const use of uses) {
    for (const id of siteTagIds(use.tagIds, byId)) {
      let set = posts.get(id);
      if (set === undefined) posts.set(id, (set = new Set()));
      set.add(use.postId);
    }
  }
  const counts = new Map<string, number>();
  for (const tag of tags) {
    if (tag.mergedIntoId === null && !tag.hidden) counts.set(tag.id, posts.get(tag.id)?.size ?? 0);
  }
  return counts;
}
