// The Stripe events super list: the answer of GET payments/admin/stripe-events (apps/api payments
// stripe-event.dto.ts, `StripeEventListBody`) and the list's state.

import { isDatePreset, type DatePreset } from '../../sales/date-presets.ts';
import { KINDS, type EventKind, type EventRow } from '../types.ts';

export type { EventRow } from '../types.ts';

export const PAGE_SIZES = [25, 50, 100] as const;
/** Rows that can be ticked one by one for an export (the API takes up to 200 ids). */
export const SELECTION_MAX = 200;
/** The deepest row page numbers reach, the same on every list; deeper rows need a filter. */
export { MAX_PAGED_ROWS } from '@mondapac/ui';
export const SEARCH_MAX = 210;

/**
 * The views (tabs). Needs attention first: it is what the badge and the dashboard count. There is
 * no view of every event, as the store keeps each one Stripe ever sent.
 */
export const VIEWS = ['attention', 'failed', 'waiting', 'refused', 'rerun'] as const;
export type View = (typeof VIEWS)[number];

export const SORTS = ['received'] as const;
export type Sort = (typeof SORTS)[number];
export type Direction = 'asc' | 'desc';
/** The newest first. */
export const DEFAULT_DIRECTION: Direction = 'desc';

/** The row actions the API names, in the order of the menu; one it does not know is ignored. */
export const ROW_ACTIONS = ['open', 'rerun', 'review'] as const;

export type ViewCounts = Readonly<Record<View, number>>;

export interface EventPage {
  readonly events: readonly EventRow[];
  readonly counts: ViewCounts;
  /** Page numbers only; null with Previous and next. */
  readonly total: number | null;
  readonly page: number | null;
  readonly pageSize: number;
  /** Previous and next: the cursor of the next page, null on the last one. */
  readonly nextCursor: string | null;
}

export const FILTER_FIELDS = ['kind', 'received'] as const;
export type FilterField = (typeof FILTER_FIELDS)[number];

/** The conditions of the filter panel; each is one value. */
export interface Filters {
  readonly kind?: EventKind;
  readonly received?: DatePreset;
}

export const filterCount = (filters: Filters): number => Object.keys(filters).length;

const isKind = (value: unknown): value is EventKind => KINDS.some((kind) => kind === value);

/** The filters a panel answer holds: only a known value of a known field. */
export function filtersOf(values: Readonly<Record<string, string | undefined>>): Filters {
  const { kind, received } = values;
  return {
    ...(isKind(kind) ? { kind } : {}),
    ...(isDatePreset(received) ? { received } : {}),
  };
}

export interface Query {
  readonly view: View;
  /** The search box as typed: a full id of Stripe. */
  readonly q: string;
  readonly filters: Filters;
  readonly sort: Sort;
  readonly direction: Direction;
  /** Page numbers: the page from 1. */
  readonly page: number;
  readonly pageSize: number;
  /** Previous and next: the cursors that opened each page after the first. */
  readonly cursors: readonly string[];
}

export const DEFAULT_QUERY: Query = {
  view: 'attention',
  q: '',
  filters: {},
  sort: 'received',
  direction: 'desc',
  page: 1,
  pageSize: PAGE_SIZES[0],
  cursors: [],
};

export const isView = (value: unknown): value is View => VIEWS.some((view) => view === value);
