// The categories and tags of the Blog posts list (blog upgrade PR 1.3): the choices of the Category
// and Tag filters and the names of the Category and Tags columns and chips, from the admin
// taxonomy read (GET blog/admin/taxonomy). A row and a filter carry ids only; names are what an
// editor typed and are rendered as plain text.

import { partsText } from '../../shared/intl.ts';
import { categoryChoices, nameIn, type CategoryChoice } from '../editor/category-options.ts';
import type { Taxonomy } from '../editor/types.ts';

/** Where the taxonomy read is: under way, answered, or failed. */
export type TaxonomyStatus = 'loading' | 'ready' | 'failed';

export interface PostsTaxonomy {
  /** A name this list does not know means "still reading", "could not read" or "removed". */
  readonly status: TaxonomyStatus;
  /** The active categories in tree order ("Recipes", "Recipes › Ramadan"): the filter choices. */
  readonly categories: readonly CategoryChoice[];
  /** Every tag by name: the filter choices. */
  readonly tags: readonly CategoryChoice[];
  /**
   * The path of a category ("Recipes › Ramadan"); a merged one as its target, an archived one
   * marked. Null: unknown.
   */
  readonly categoryName: (id: string | null | undefined) => string | null;
  /** The name of a tag; null when this list does not know it. */
  readonly tagName: (id: string) => string | null;
}

export const NO_TAXONOMY: PostsTaxonomy = {
  status: 'loading',
  categories: [],
  tags: [],
  categoryName: () => null,
  tagName: () => null,
};

/** The list when the taxonomy read failed: no choices, and no name for any id. */
export const FAILED_TAXONOMY: PostsTaxonomy = { ...NO_TAXONOMY, status: 'failed' };

/** The message key (under blog.list) for an id that has no name in `taxonomy`. */
export function missingNameKey(
  taxonomy: PostsTaxonomy,
  kind: 'category' | 'tag',
): 'name.loading' | 'name.failed' | 'name.removed-category' | 'name.removed-tag' {
  if (taxonomy.status === 'loading') return 'name.loading';
  if (taxonomy.status === 'failed') return 'name.failed';
  return kind === 'category' ? 'name.removed-category' : 'name.removed-tag';
}

export function postsTaxonomy(
  taxonomy: Taxonomy,
  locale: string,
  archived: (name: string) => string = (name) => name,
): PostsTaxonomy {
  const byId = new Map(taxonomy.categories.map((category) => [category.id, category]));
  const tagById = new Map(taxonomy.tags.map((tag) => [tag.id, tag.name]));
  // A merged tag is named as the tag it was merged into (its own name if that one is unknown).
  for (const merged of taxonomy.mergedTags ?? []) {
    tagById.set(merged.id, tagById.get(merged.mergedIntoId) ?? merged.name);
  }
  const pathOf = (id: string): string | null => {
    const stored = byId.get(id);
    if (stored === undefined) return null;
    // A post of a merged category shows under the one it was merged into.
    const merged = stored.mergedIntoId ?? null;
    const category = merged === null ? stored : (byId.get(merged) ?? stored);
    const own = nameIn(category.names, locale);
    const parent =
      category.parentId === undefined || category.parentId === null
        ? undefined
        : byId.get(category.parentId);
    const path =
      parent === undefined ? own : partsText([nameIn(parent.names, locale), own], locale, ' › ');
    return category.state === 'archived' ? archived(path) : path;
  };
  return {
    status: 'ready',
    // Active categories only (categoryChoices leaves merged and archived ones out).
    categories: categoryChoices(taxonomy.categories, locale),
    tags: [...taxonomy.tags]
      .sort((a, b) => a.name.localeCompare(b.name, locale) || a.id.localeCompare(b.id))
      .map((tag) => ({ value: tag.id, label: tag.name })),
    categoryName: (id) => (id === null || id === undefined ? null : pathOf(id)),
    tagName: (id) => tagById.get(id) ?? null,
  };
}
