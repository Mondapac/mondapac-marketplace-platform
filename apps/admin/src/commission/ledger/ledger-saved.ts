// Saved filters of the seller page's Commission ledger (list key `admin.commission-payouts.seller-ledger`,
// generic routes of the lists module): the closed document a saved filter keeps and the two
// conversions between it and the list's own query. The seller comes from the page, and the search
// text, paging and columns are never saved.

import { stringsOf } from '../../sales/sales-saved.ts';
import {
  DEFAULT_QUERY,
  SORTS,
  defaultDirection,
  filtersOf,
  filterCount,
  type Direction,
  type Filters,
  type Query,
  type Sort,
} from './ledger-list-types.ts';

export const LIST_KEY = 'admin.commission-payouts.seller-ledger';

/** The document a saved filter holds: keys the page did not change are left out. */
export interface SavedPayload {
  readonly v: 1;
  readonly view: 'all';
  readonly filters?: Filters;
  readonly sort?: Sort;
  readonly direction?: Direction;
}

/** Whether the list shows anything a saved filter could keep (a filter or another sort). */
export function somethingToSave(query: Query): boolean {
  return (
    filterCount(query.filters) > 0 ||
    query.sort !== DEFAULT_QUERY.sort ||
    query.direction !== defaultDirection()
  );
}

/** The document that saves what the list shows now. */
export function payloadOf(query: Query): SavedPayload {
  return {
    v: 1,
    view: 'all',
    ...(filterCount(query.filters) === 0 ? {} : { filters: query.filters }),
    ...(query.sort !== DEFAULT_QUERY.sort ? { sort: query.sort } : {}),
    ...(query.direction !== defaultDirection() ? { direction: query.direction } : {}),
  };
}

/** The query a saved filter opens, on its first page; a value the list does not know is dropped. */
export function queryOf(payload: SavedPayload): Query {
  const sort = SORTS.find((value) => value === payload.sort) ?? DEFAULT_QUERY.sort;
  return {
    ...DEFAULT_QUERY,
    filters: filtersOf(stringsOf(payload.filters)),
    sort,
    direction: payload.direction === 'asc' ? 'asc' : defaultDirection(),
  };
}
