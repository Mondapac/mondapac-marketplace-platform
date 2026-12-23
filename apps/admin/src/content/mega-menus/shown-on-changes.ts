import { kindOf, type MenuPageChange, type MenuPageRow } from './menu-settings-types.ts';

// The "Shown on" tab of one menu: the rows as they are now, and what a save sends of them. Pure.

/** A row of the tab; `from` is set on a page that has another choice until this is saved. */
export interface ShownRow extends MenuPageRow {
  /** The menu the page leaves (null: it has no mega menu now); absent when it follows the default. */
  readonly from?: string | null;
}

const isCategory = (row: MenuPageRow): boolean => kindOf(row.target) === 'category';
const sameOptions = (a: MenuPageRow, b: MenuPageRow): boolean =>
  a.includeSubcategories === b.includeSubcategories && a.includeProducts === b.includeProducts;

/** A page that is added; a category starts with its subcategories and without its products. */
export const addedRow = (
  target: string,
  menuId: string,
  title: string | null,
  current: MenuPageRow | undefined,
): ShownRow => {
  return {
    target,
    kind: kindOf(target),
    menuId,
    includeSubcategories: kindOf(target) === 'category',
    includeProducts: false,
    status: current?.status ?? 'live',
    title: current?.title ?? title,
    path: current?.path ?? null,
    ...(current === undefined ? {} : { from: current.menuId }),
  };
};

/** One change for each page that was added, removed or has other options. */
export function changesOf(
  saved: readonly MenuPageRow[],
  rows: readonly ShownRow[],
  menuId: string,
): readonly MenuPageChange[] {
  const before = new Map(saved.map((row) => [row.target, row]));
  const kept = new Set(rows.map((row) => row.target));
  return [
    ...saved
      .filter((row) => !kept.has(row.target))
      .map((row): MenuPageChange => ({ target: row.target, choice: null })),
    ...rows
      .filter((row) => {
        const old = before.get(row.target);
        return old === undefined || !sameOptions(old, row);
      })
      .map((row): MenuPageChange => ({
        target: row.target,
        choice: {
          menuId,
          ...(isCategory(row)
            ? {
                includeSubcategories: row.includeSubcategories,
                includeProducts: row.includeProducts,
              }
            : {}),
        },
      })),
  ];
}

/**
 * The admin's own edits on top of what is saved now, after another admin saved first: pages the
 * admin removed stay removed, pages added stay added, changed options stay changed. Everything
 * else follows the other admin.
 */
export function rebase(
  before: readonly MenuPageRow[],
  mine: readonly ShownRow[],
  now: readonly MenuPageRow[],
): readonly ShownRow[] {
  const old = new Map(before.map((row) => [row.target, row]));
  const own = new Map(mine.map((row) => [row.target, row]));
  const saved = new Set(now.map((row) => row.target));
  return [
    ...now
      .filter((row) => own.has(row.target) || !old.has(row.target))
      .map((row): ShownRow => {
        const wanted = own.get(row.target);
        const base = old.get(row.target);
        if (wanted === undefined || (base !== undefined && sameOptions(base, wanted))) return row;
        return {
          ...row,
          includeSubcategories: wanted.includeSubcategories,
          includeProducts: wanted.includeProducts,
        };
      }),
    // Added here and still not on this menu; a page another admin took off meanwhile is not put
    // back unless its options were being changed.
    ...mine.filter((row) => {
      if (saved.has(row.target)) return false;
      const base = old.get(row.target);
      return base === undefined || !sameOptions(base, row);
    }),
  ];
}

/**
 * The added rows with the choice their pages have now (`current`, a read of the targets), so the
 * tab names the menu a page really leaves; a page that follows the default again leaves none.
 */
export const withCurrentChoice = (
  rows: readonly ShownRow[],
  added: ReadonlySet<string>,
  current: readonly MenuPageRow[],
): readonly ShownRow[] => {
  const now = new Map(current.map((row) => [row.target, row]));
  return rows.map((row) => {
    if (!added.has(row.target)) return row;
    const choice = now.get(row.target);
    const page = Object.fromEntries(
      Object.entries(row).filter(([key]) => key !== 'from'),
    ) as unknown as MenuPageRow;
    return choice === undefined ? page : { ...page, from: choice.menuId };
  });
};
