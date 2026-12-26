// The category choices of a post: each top category followed by its subcategories, named
// "Recipes › Ramadan". Categories have two levels at most (john, Q1, 23 Dec 2026). The taxonomy
// read carries `parentId` and `state` since the categories API of the blog upgrade (PR 1.1): only
// active categories are offered; a post's own merged or archived category stays, marked.

import { localizedEntry } from '@mondapac/ui/format';
import { partsText } from '../../shared/intl.ts';
import type { Taxonomy } from './types.ts';

export interface CategoryChoice {
  readonly value: string;
  readonly label: string;
}

type Category = Taxonomy['categories'][number];

const byPosition = (a: Category, b: Category): number =>
  (a.position ?? 0) - (b.position ?? 0) || a.slug.localeCompare(b.slug);

/** The name for a reader of `locale`: that language, else English, else the first one. */
export function nameIn(names: Readonly<Record<string, string>>, locale: string): string {
  return localizedEntry(names, locale)?.text ?? '';
}

/** The state a category is in; a read before PR 1.1 has none, so every category is active. */
export type CategoryState = NonNullable<Category['state']>;

/**
 * The choices in tree order: the active categories, and `current` (the post's own category) even
 * when merged or archived, its label passed through `mark`. A subcategory whose parent is not in
 * the list (archived, say) is shown as a top category, so a post that uses it still shows its
 * choice.
 */
export function categoryChoices(
  all: Taxonomy['categories'],
  locale: string,
  current: string | null = null,
  mark: (label: string, state: CategoryState) => string = (label) => label,
): CategoryChoice[] {
  const stateOf = (category: Category): CategoryState => category.state ?? 'active';
  const categories = all.filter(
    (category) => stateOf(category) === 'active' || category.id === current,
  );
  const labelOf = (category: Category, label: string): string =>
    stateOf(category) === 'active' ? label : mark(label, stateOf(category));
  const ids = new Set(categories.map((category) => category.id));
  const parentOf = (category: Category): string | null =>
    category.parentId !== undefined && category.parentId !== null && ids.has(category.parentId)
      ? category.parentId
      : null;
  const tops = categories.filter((category) => parentOf(category) === null).sort(byPosition);
  const choices: CategoryChoice[] = [];
  for (const top of tops) {
    const topName = nameIn(top.names, locale);
    choices.push({ value: top.id, label: labelOf(top, topName) });
    const children = categories.filter((category) => parentOf(category) === top.id);
    for (const child of children.sort(byPosition)) {
      choices.push({
        value: child.id,
        label: labelOf(child, partsText([topName, nameIn(child.names, locale)], locale, ' › ')),
      });
    }
  }
  return choices;
}
