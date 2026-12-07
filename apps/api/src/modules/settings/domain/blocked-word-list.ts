import type { BlockedWordSource } from './blocked-words';

// The page of the Market's blocked words (unified blocked words phase 3): the views, filters and
// sorts of the list, as pure functions over rows. The words are shown only to admins holding the
// Content view key.

export const BLOCKED_WORD_VIEWS = ['live', 'removed', 'all'] as const;
export type BlockedWordView = (typeof BLOCKED_WORD_VIEWS)[number];

export const BLOCKED_WORD_SORTS = ['word', 'added', 'category'] as const;
export type BlockedWordSort = (typeof BLOCKED_WORD_SORTS)[number];

export const BLOCKED_WORD_EXPORT_COLUMNS = ['note', 'source', 'added', 'removed'] as const;
export type BlockedWordExportColumn = (typeof BLOCKED_WORD_EXPORT_COLUMNS)[number];

export interface BlockedWordSelector {
  readonly view: BlockedWordView;
  readonly q: string | null;
  readonly categoryId: string | null;
  readonly source: BlockedWordSource | null;
}

/** A row as the list reads it. */
export interface BlockedWordListRow {
  readonly id: string;
  readonly language: string;
  readonly word: string;
  readonly categoryId: string;
  readonly categoryName: string;
  readonly source: BlockedWordSource;
  readonly note: string | null;
  readonly addedAtMs: number;
  readonly removedAtMs: number | null;
}

export const inView = (row: BlockedWordListRow, view: BlockedWordView): boolean =>
  view === 'all' ? true : view === 'live' ? row.removedAtMs === null : row.removedAtMs !== null;

/** The search text, the category and the source (not the view: the tabs count over these). */
export function matchesFilters(row: BlockedWordListRow, selector: BlockedWordSelector): boolean {
  if (selector.categoryId !== null && row.categoryId !== selector.categoryId) return false;
  if (selector.source !== null && row.source !== selector.source) return false;
  if (selector.q !== null) {
    const needle = selector.q.toLowerCase();
    if (!row.word.includes(needle) && !(row.note ?? '').toLowerCase().includes(needle))
      return false;
  }
  return true;
}

export function sortBlockedWordRows(
  rows: readonly BlockedWordListRow[],
  sort: BlockedWordSort,
  direction: 'asc' | 'desc',
): readonly BlockedWordListRow[] {
  const sign = direction === 'asc' ? 1 : -1;
  const compare = (a: BlockedWordListRow, b: BlockedWordListRow): number => {
    if (sort === 'added') return a.addedAtMs - b.addedAtMs;
    if (sort === 'category') return a.categoryName.localeCompare(b.categoryName);
    return a.word.localeCompare(b.word);
  };
  // Ties by word then id, so a page never shows a row twice.
  return [...rows].sort(
    (a, b) => sign * compare(a, b) || a.word.localeCompare(b.word) || a.id.localeCompare(b.id),
  );
}
