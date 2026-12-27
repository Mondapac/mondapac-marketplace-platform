// The Money checks super list: the answer of GET commission-payouts/admin/money-checks/differences
// (apps/api commission-payouts money-check.dto.ts, `MoneyDifferenceListBody`) and the list's state.

import { isDatePreset, type DatePreset } from '../../sales/date-presets.ts';
import { CHECKS, type CheckName, type DifferenceRow } from '../types.ts';

export type { DifferenceRow } from '../types.ts';

export const PAGE_SIZES = [25, 50, 100] as const;
/** Rows that can be ticked one by one for an export (the API takes up to 200 ids). */
export const SELECTION_MAX = 200;
/** The deepest row page numbers reach, the same on every list; deeper rows need a filter. */
export { MAX_PAGED_ROWS } from '@mondapac/ui';
/** The store search: 2 to 80 characters (an id is matched exactly instead). */
export const SEARCH_MIN = 2;
export const SEARCH_MAX = 80;

/** The views (tabs). Open first: it is what waits for an admin. */
export const VIEWS = ['open', 'closed', 'cleared', 'all'] as const;
export type View = (typeof VIEWS)[number];

export const SORTS = ['found', 'last-found'] as const;
export type Sort = (typeof SORTS)[number];
export type Direction = 'asc' | 'desc';
/** Both sorts start with the newest. */
export const defaultDirection = (_sort: Sort): Direction => 'desc';

/** The row actions the API names, in the order of the menu; one it does not know is ignored. */
export const ROW_ACTIONS = ['open', 'close'] as const;

export type ViewCounts = Readonly<Record<View, number>>;

export interface DifferencePage {
  readonly differences: readonly DifferenceRow[];
  readonly counts: ViewCounts;
  /** Page numbers only; null with Previous and next. */
  readonly total: number | null;
  readonly page: number | null;
  readonly pageSize: number;
  /** Previous and next: the cursor of the next page, null on the last one. */
  readonly nextCursor: string | null;
  /** The store search matched more stores than can be listed: the admin should narrow it. */
  readonly searchCapped: boolean;
}

export const FILTER_FIELDS = ['check', 'found'] as const;
export type FilterField = (typeof FILTER_FIELDS)[number];

/** The conditions of the filter panel; each is one value. */
export interface Filters {
  readonly check?: CheckName;
  readonly found?: DatePreset;
}

export const filterCount = (filters: Filters): number => Object.keys(filters).length;

export const isCheck = (value: unknown): value is CheckName =>
  CHECKS.some((check) => check === value);

/** The filters a panel answer holds: only a known value of a known field. */
export function filtersOf(values: Readonly<Record<string, string | undefined>>): Filters {
  const { check, found } = values;
  return {
    ...(isCheck(check) ? { check } : {}),
    ...(isDatePreset(found) ? { found } : {}),
  };
}

export interface Query {
  readonly view: View;
  /** The search box as typed: an id (exact) or a part of a store name. */
  readonly q: string;
  readonly filters: Filters;
  /** One seller's differences, from a link (`?sellerId=`); the panel has no picker for it. */
  readonly sellerId: string | null;
  readonly sort: Sort;
  readonly direction: Direction;
  /** Page numbers: the page from 1. */
  readonly page: number;
  readonly pageSize: number;
  /** Previous and next: the cursors that opened each page after the first. */
  readonly cursors: readonly string[];
}

export const DEFAULT_QUERY: Query = {
  view: 'open',
  q: '',
  filters: {},
  sellerId: null,
  sort: 'found',
  direction: 'desc',
  page: 1,
  pageSize: PAGE_SIZES[0],
  cursors: [],
};

export const isView = (value: unknown): value is View => VIEWS.some((view) => view === value);
