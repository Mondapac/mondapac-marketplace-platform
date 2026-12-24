import { newRow, type PageRow } from './popup-form.ts';

// The pages a popup is aimed at, as the Where section shows them: every page, or the home page,
// every category or product page, and single categories, products, stores and landing pages picked by
// name (PRs 3.2 and 4.1).
// The form keeps the API's rows; these functions read and change them.

/** The scopes that can stand for all of their pages, or name some of them. */
export type PickedScope = 'category' | 'product';
/** The scopes whose pages are picked by name; a store or a landing page is always one of them. */
export type NamedScope = PickedScope | 'seller' | 'landing';
/** The choices that need no name. */
export type WholeScope = 'home' | PickedScope;

const named = (row: PageRow): boolean => row.scopeId.trim() !== '';
/** "Include subcategories" with no category yet, as the Category sale template starts. */
const waiting = (row: PageRow): boolean =>
  row.scope === 'category' && row.includeSubcategories && !named(row);

export interface PagesView {
  /** Every page popups may show on. */
  readonly every: boolean;
  /** The whole kinds that are on. */
  readonly whole: readonly WholeScope[];
  readonly categories: readonly PageRow[];
  readonly products: readonly PageRow[];
  readonly sellers: readonly PageRow[];
  readonly landings: readonly PageRow[];
  /** A category is still to be chosen. */
  readonly waiting: PageRow | undefined;
}

export function pagesView(pages: readonly PageRow[]): PagesView {
  const has = (scope: WholeScope) =>
    pages.some((row) => row.scope === scope && !named(row) && !waiting(row));
  const picks = (scope: NamedScope) => pages.filter((row) => row.scope === scope && named(row));
  return {
    every: pages.some((row) => row.scope === 'all'),
    whole: (['home', 'category', 'product'] as const).filter(has),
    categories: picks('category'),
    products: picks('product'),
    sellers: picks('seller'),
    landings: picks('landing'),
    waiting: pages.find(waiting),
  };
}

/** Turns a whole kind on or off. On, it covers the single ones of its kind, so they leave. */
export function withWhole(
  pages: readonly PageRow[],
  scope: WholeScope,
  on: boolean,
): readonly PageRow[] {
  const rest = pages.filter((row) => !waiting(row) && (row.scope !== scope || (!on && named(row))));
  return on ? [...rest, newRow(scope)] : rest;
}

/**
 * The single pages of one kind, by id. One that was there keeps its row; a new category
 * includes its subcategories until the admin turns that off.
 */
export function withPicks(
  pages: readonly PageRow[],
  scope: NamedScope,
  ids: readonly string[],
): readonly PageRow[] {
  const mine = pages.filter((row) => row.scope === scope && named(row));
  const others = pages.filter((row) => !mine.includes(row) && !(ids.length > 0 && waiting(row)));
  return [
    ...others,
    ...ids.map(
      (id) =>
        mine.find((row) => row.scopeId === id) ?? {
          ...newRow(scope),
          scopeId: id,
          includeSubcategories: scope === 'category',
        },
    ),
  ];
}
