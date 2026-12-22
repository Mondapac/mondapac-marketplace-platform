import { STATUS_FILTERS, type StatusFilter } from './types.ts';

/** What the tree page keeps for the admin who leaves it for a category page and comes back. */
export interface TreeViewState {
  readonly q: string;
  readonly status: StatusFilter;
  readonly missing: string;
  readonly featureSet: string;
  readonly expanded: readonly string[];
}

export const TREE_VIEW_KEY = 'mp-categories-tree-view';

/** Reads the kept state; anything damaged or from another shape is ignored. */
export function readTreeViewState(storage: Pick<Storage, 'getItem'>): TreeViewState | null {
  try {
    const raw = storage.getItem(TREE_VIEW_KEY);
    if (raw === null) return null;
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null) return null;
    const v = value as Record<string, unknown>;
    const strings = (x: unknown): x is string[] =>
      Array.isArray(x) && x.every((item) => typeof item === 'string');
    if (
      typeof v['q'] !== 'string' ||
      typeof v['missing'] !== 'string' ||
      typeof v['featureSet'] !== 'string' ||
      !(STATUS_FILTERS as readonly unknown[]).includes(v['status']) ||
      !strings(v['expanded'])
    ) {
      return null;
    }
    return {
      q: v['q'],
      status: v['status'] as StatusFilter,
      missing: v['missing'],
      featureSet: v['featureSet'],
      expanded: v['expanded'],
    };
  } catch {
    return null;
  }
}

export function writeTreeViewState(storage: Pick<Storage, 'setItem'>, state: TreeViewState): void {
  try {
    storage.setItem(TREE_VIEW_KEY, JSON.stringify(state));
  } catch {
    // A browser that refuses storage still has the page as it is.
  }
}
