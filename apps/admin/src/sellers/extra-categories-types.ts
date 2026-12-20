// Answers of the admin per-seller category exception routes (apps/api
// seller-category-exception-admin.controller.ts; business activities v2 phase 4, FE-167).

/** Read the list and the categories that may be opened. */
export const EXTRA_CATEGORIES_READ_PERMISSION = 'catalog.business-activity.read';
/** Open or remove a category (each write also asks a fresh two-step code). */
export const EXTRA_CATEGORIES_EDIT_PERMISSION = 'catalog.business-activity.edit';
/** At most this many categories in one add. */
export const EXTRA_ADD_MAX = 10;
export const EXTRA_REASON_MAX = 300;
/** The end date may be at most this many days ahead. */
export const EXTRA_END_MAX_DAYS = 730;

export interface ExtraCategory {
  readonly id: string;
  readonly categoryId: string;
  /** Null once the category is no longer live. */
  readonly categoryName: string | null;
  readonly parentName: string | null;
  readonly depth: number | null;
  readonly reason: string;
  /** Null: until removed. */
  readonly endsAt: string | null;
  /** False once the end date has passed. */
  readonly live: boolean;
  readonly addedAt: string;
  readonly addedBy: {
    readonly kind: 'member' | 'platform';
    readonly displayName: string | null;
  } | null;
}

export interface ExtraCategoryList {
  readonly items: readonly ExtraCategory[];
  /** How many one seller may hold. */
  readonly max: number;
}

/** One level 1 or 2 category that may be opened, as the picker needs it. */
export interface ExtraCategoryOption {
  readonly id: string;
  readonly label: string;
}

export const extraCategoriesPath = (sellerId: string): string =>
  `catalog/admin/sellers/${encodeURIComponent(sellerId)}/category-exceptions`;

export const extraCategoryPath = (sellerId: string, exceptionId: string): string =>
  `${extraCategoriesPath(sellerId)}/${encodeURIComponent(exceptionId)}`;

/** The picker's options from the activity category tree: departments and the categories under them. */
export function extraCategoryOptions(
  branches: readonly { id: string; parentId: string | null; depth: number; name: string }[],
): ExtraCategoryOption[] {
  const names = new Map(branches.map((b) => [b.id, b.name]));
  return branches.map((b) => {
    const parent = b.parentId === null ? undefined : names.get(b.parentId);
    return {
      id: b.id,
      label: b.depth === 0 || parent === undefined ? b.name : `${parent} › ${b.name}`,
    };
  });
}

/**
 * The instant an exception ends for an end date picked as a day: the start of the next day in the
 * browser's zone, so the seller keeps the category for the whole day picked. Null for no date.
 */
export function endsAtOf(day: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (match === null) return null;
  const next = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + 1);
  return next.toISOString();
}
