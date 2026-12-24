// Saved filters of the Delivery costs list (list key `admin.ordering.delivery-costs`, generic
// routes of the lists module): the closed document a saved filter keeps, and the two conversions
// between it and the page's own query. The search text and the seller link are never saved, and neither
// is a custom paid range (a saved date filter is a preset, so that it still means something later).

import type { SavedFilter, SavedFiltersAnswer } from '../sales-saved.ts';
import { stringsOf } from '../sales-saved.ts';
import { isDatePreset } from '../date-presets.ts';
import {
  DEFAULT_QUERY,
  FILTER_FIELDS,
  SORTS,
  TABS,
  filtersOf,
  type Direction,
  type Filters,
  type Query,
  type Sort,
  type Tab,
} from './delivery-costs-types.ts';

export const LIST_KEY = 'admin.ordering.delivery-costs';

/** The document the API validates: keys the page did not change are left out. */
export interface SavedPayload {
  readonly v: 1;
  readonly tab: Tab;
  readonly filters?: Filters;
  readonly sort?: Sort;
  readonly direction?: Direction;
}

export type SavedDeliveryCost = SavedFilter<SavedPayload>;
export type SavedDeliveryCosts = SavedFiltersAnswer<SavedPayload>;

/** The filters a saved filter keeps: all but a custom paid range. */
export function savableFilters({ paid, ...filters }: Filters): Filters {
  return Object.fromEntries(
    FILTER_FIELDS.flatMap((field) => {
      const value = { ...filters, ...(isDatePreset(paid) ? { paid } : {}) }[field];
      return value === undefined ? [] : [[field, value]];
    }),
  );
}

/** The document that saves what the page shows now. */
export function payloadOf(query: Query, paging: 'pages' | 'prev-next'): SavedPayload {
  const filters = savableFilters(query.filters);
  const sorted = paging === 'pages';
  return {
    v: 1,
    tab: query.tab,
    ...(Object.keys(filters).length === 0 ? {} : { filters }),
    ...(sorted && query.sort !== DEFAULT_QUERY.sort ? { sort: query.sort } : {}),
    ...(sorted && query.direction !== DEFAULT_QUERY.direction
      ? { direction: query.direction }
      : {}),
  };
}

/** The page query a saved filter opens, on its first page; a value the page does not know is dropped. */
export function queryOf(payload: SavedPayload, paging: 'pages' | 'prev-next'): Query {
  const tab = TABS.find((value) => value === payload.tab) ?? DEFAULT_QUERY.tab;
  // Previous and next keeps to the default sort: a saved sort needs page numbers.
  const sort = paging === 'pages' ? SORTS.find((value) => value === payload.sort) : undefined;
  return {
    ...DEFAULT_QUERY,
    tab,
    filters: savableFilters(filtersOf(stringsOf(payload.filters))),
    sort: sort ?? DEFAULT_QUERY.sort,
    direction:
      // A direction belongs to its sort: one saved with a sort the list no longer has goes with it.
      paging === 'pages' &&
      (payload.sort === undefined || sort !== undefined) &&
      (payload.direction === 'asc' || payload.direction === 'desc')
        ? payload.direction
        : DEFAULT_QUERY.direction,
  };
}
