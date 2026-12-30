import { useSyncExternalStore } from 'react';
import type { AiDraftMarks, TranslationKey, TranslationRow, TranslationStatus } from './types.ts';

// The cells of one row (translation, status, Actions) show what was just saved without reading
// the list again: the list keeps its page (so Enter can move to the next row), and a changed row
// is read afresh when the view, the filters or the page change. A change of the list's own config
// would read the page again, so the changes live here, outside the config.

export interface RowChange {
  readonly text: string | null;
  readonly status: TranslationStatus;
  readonly keys: readonly TranslationKey[];
  readonly approvableByYou: boolean;
  readonly mine: boolean;
  readonly newClaim: boolean;
  readonly aiDraft: AiDraftMarks | null;
  readonly needsHumanReview: boolean;
}

export interface RowStore {
  readonly get: (id: string) => RowChange | undefined;
  readonly set: (id: string, change: RowChange) => void;
  /** The list is read again: these rows show what it answers. */
  readonly forget: (ids: readonly string[]) => void;
  readonly subscribe: (listener: () => void) => () => void;
}

export function createRowStore(): RowStore {
  const changes = new Map<string, RowChange>();
  const listeners = new Set<() => void>();
  return {
    get: (id) => changes.get(id),
    set(id, change) {
      changes.set(id, change);
      for (const listener of listeners) listener();
    },
    forget(ids) {
      for (const id of ids) changes.delete(id);
      for (const listener of listeners) listener();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/** The row with the change a save or an approval made, if any. */
export function useRow(store: RowStore, row: TranslationRow): TranslationRow {
  const change = useSyncExternalStore(
    store.subscribe,
    () => store.get(row.id),
    () => undefined,
  );
  return change === undefined ? row : { ...row, ...change };
}
