// The categories and tags of the Blog posts list (blog upgrade PR 1.3): the choices of the Category
// and Tag filters and the names of the Category and Tags columns and chips, from the admin
// taxonomy read (GET blog/admin/taxonomy). A row and a filter carry ids only; names are what an
// editor typed and are rendered as plain text.

import { categoryChoices, nameIn, type CategoryChoice } from '../editor/category-options.ts';
import type { Taxonomy } from '../editor/types.ts';

export interface PostsTaxonomy {
  /** The active categories in tree order ("Recipes", "Recipes › Ramadan"): the filter choices. */
  readonly categories: readonly CategoryChoice[];
  /** Every tag by name: the filter choices. */
  readonly tags: readonly CategoryChoice[];
  /** The path of a category ("Recipes › Ramadan"); a merged one as its target. Null: unknown. */
  readonly categoryName: (id: string | null | undefined) => string | null;
  /** The name of a tag; null when this list does not know it. */
  readonly tagName: (id: string) => string | null;
}

export const NO_TAXONOMY: PostsTaxonomy = {
  categories: [],
  tags: [],
  categoryName: () => null,
  tagName: () => null,
};

const isActive = (category: Taxonomy['categories'][number]): boolean =>
  category.state === undefined || category.state === 'active';

export function postsTaxonomy(taxonomy: Taxonomy, locale: string): PostsTaxonomy {
  const byId = new Map(taxonomy.categories.map((category) => [category.id, category]));
  const tagById = new Map(taxonomy.tags.map((tag) => [tag.id, tag.name]));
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
    return parent === undefined ? own : `${nameIn(parent.names, locale)} › ${own}`;
  };
  return {
    categories: categoryChoices(taxonomy.categories.filter(isActive), locale),
    tags: [...taxonomy.tags]
      .sort((a, b) => a.name.localeCompare(b.name, locale) || a.id.localeCompare(b.id))
      .map((tag) => ({ value: tag.id, label: tag.name })),
    categoryName: (id) => (id === null || id === undefined ? null : pathOf(id)),
    tagName: (id) => tagById.get(id) ?? null,
  };
}
