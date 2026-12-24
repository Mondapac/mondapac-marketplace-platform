import { newRow, type PageRow } from './popup-form.ts';
import { UNSERVED_PAGE_SCOPES } from './popup-types.ts';

// The pages a popup is aimed at, as the Where section shows them: every page, or the home page,
// every category or product page, and single categories and products picked by name (PR 3.2).
// The form keeps the API's rows; these functions read and change them.

/** The scopes that can stand for all of their pages, or name some of them. */
export type PickedScope = 'category' | 'product';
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
  /** A category is still to be chosen. */
  readonly waiting: PageRow | undefined;
  /** Rows the buyer site does not show yet (Y5); a draft may still hold some. */
  readonly unserved: readonly PageRow[];
}

export function pagesView(pages: readonly PageRow[]): PagesView {
  const has = (scope: WholeScope) =>
    pages.some((row) => row.scope === scope && !named(row) && !waiting(row));
  return {
    every: pages.some((row) => row.scope === 'all'),
    whole: (['home', 'category', 'product'] as const).filter(has),
    categories: pages.filter((row) => row.scope === 'category' && named(row)),
    products: pages.filter((row) => row.scope === 'product' && named(row)),
    waiting: pages.find(waiting),
    unserved: pages.filter((row) => UNSERVED_PAGE_SCOPES.includes(row.scope)),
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
 * The single categories or products, by id. One that was there keeps its row; a new category
 * includes its subcategories until the admin turns that off.
 */
export function withPicks(
  pages: readonly PageRow[],
  scope: PickedScope,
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
