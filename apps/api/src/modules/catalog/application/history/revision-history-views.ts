/**
 * The shared revision-history pattern (revision history design): a revision's changes grouped and
 * worded for people, whatever record they come from (attributes, categories). Pure, no I/O.
 */

/** The groups of one revision's changes, in the order the History tab shows them. */
export const HISTORY_GROUPS = ['settings', 'added', 'removed', 'changed', 'translations'] as const;
export type HistoryGroup = (typeof HISTORY_GROUPS)[number];

/** A revision with more changes than this is labelled "Bulk change". */
export const BULK_CHANGE_MIN = 20;
/** Revisions per page of the list (default and largest). */
export const REVISION_PAGE_DEFAULT = 20;
export const REVISION_PAGE_MAX = 50;
/** Changes per page of the per-revision and cross-revision lists (default and largest). */
export const CHANGE_PAGE_DEFAULT = 50;
export const CHANGE_PAGE_MAX = 200;
/** The default page size of a Changes list (the list query contract). */
export const CHANGE_LIST_PAGE_SIZE = 25;
/** The rows a changes list reads into memory to sort and page them; more is `too-many`. */
export const CHANGE_LIST_MAX_ROWS = 10_000;
/** The one sort of a Changes list: by revision (newest first by default). */
export const CHANGE_SORTS = ['revision'] as const;
/** Revisions one request reads at most while it looks for a full page; the answer then resumes. */
export const HISTORY_SCAN_MAX = 200;
/** The rows an export holds at most; a larger history is refused whole, never cut. */
export const HISTORY_EXPORT_MAX_ROWS = 20000;
/** The longest search text. */
export const HISTORY_SEARCH_MAX = 120;

/** One change, worded for the History tab and the Changes table. */
export interface HistoryChange {
  readonly group: HistoryGroup;
  /** The raw field key (`bounds.maxLength`, `option.IN.added`). */
  readonly field: string;
  /** What changed in words: "Longest text", "Value added". */
  readonly label: string;
  /** The value code the change belongs to, or null for a setting. */
  readonly item: string | null;
  readonly locale: string | null;
  /** Readable values: "—" for empty, Yes / No, "No limit". */
  readonly before: string;
  readonly after: string;
}

export interface GroupCount {
  readonly group: HistoryGroup;
  readonly count: number;
}

/** The count of each non-empty group, in the display order. */
export function summaryOfChanges(changes: readonly HistoryChange[]): readonly GroupCount[] {
  return HISTORY_GROUPS.flatMap((group) => {
    const count = changes.filter((change) => change.group === group).length;
    return count === 0 ? [] : [{ group, count }];
  });
}

/** Groups first (display order), then the order the diff gave. */
export function orderedChanges(changes: readonly HistoryChange[]): readonly HistoryChange[] {
  return HISTORY_GROUPS.flatMap((group) => changes.filter((change) => change.group === group));
}

export const isBulk = (changes: readonly HistoryChange[]): boolean =>
  changes.length > BULK_CHANGE_MIN;

/** Search over what a person reads: label, item, locale and both values, case ignored. */
export function matchesSearch(change: HistoryChange, needle: string): boolean {
  const text = needle.toLowerCase();
  return [change.label, change.item ?? '', change.locale ?? '', change.before, change.after].some(
    (part) => part.toLowerCase().includes(text),
  );
}
