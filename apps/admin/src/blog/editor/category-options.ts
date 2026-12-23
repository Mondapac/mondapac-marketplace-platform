// The category choices of a post: each top category followed by its subcategories, named
// "Recipes › Ramadan". Categories have two levels at most (john, Q1, 23 Dec 2026). The taxonomy
// read carries `parentId` once the categories API of the blog upgrade (PR 1.1) is merged; until
// then every category is a top one and the list is flat.

import type { Taxonomy } from './types.ts';

export interface CategoryChoice {
  readonly value: string;
  readonly label: string;
}

type Category = Taxonomy['categories'][number];

const byPosition = (a: Category, b: Category): number =>
  (a.position ?? 0) - (b.position ?? 0) || a.slug.localeCompare(b.slug);

/** The name in `locale`, else English, else the first one. */
export function nameIn(names: Readonly<Record<string, string>>, locale: string): string {
  return names[locale] ?? names.en ?? Object.values(names)[0] ?? '';
}

/**
 * The choices in tree order. A subcategory whose parent is not in the list (archived, say) is shown
 * as a top category, so a post that uses it still shows its choice.
 */
export function categoryChoices(
  categories: Taxonomy['categories'],
  locale: string,
): CategoryChoice[] {
  const ids = new Set(categories.map((category) => category.id));
  const parentOf = (category: Category): string | null =>
    category.parentId !== undefined && category.parentId !== null && ids.has(category.parentId)
      ? category.parentId
      : null;
  const tops = categories.filter((category) => parentOf(category) === null).sort(byPosition);
  const choices: CategoryChoice[] = [];
  for (const top of tops) {
    const topName = nameIn(top.names, locale);
    choices.push({ value: top.id, label: topName });
    const children = categories.filter((category) => parentOf(category) === top.id);
    for (const child of children.sort(byPosition)) {
      choices.push({ value: child.id, label: `${topName} › ${nameIn(child.names, locale)}` });
    }
  }
  return choices;
}
