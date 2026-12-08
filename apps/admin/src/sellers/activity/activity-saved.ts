// Saved filters of the seller Activity tab (list key `admin.sellers.seller-activity`, generic routes
// of the lists module): the closed document a saved filter keeps and the two conversions between it
// and the list's own query. The seller comes from the page; the search text is never saved.

import { stringsOf } from '../../sales/sales-saved.ts';
import {
  DEFAULT_QUERY,
  SORTS,
  VIEWS,
  defaultDirection,
  filterCount,
  filtersOf,
  type Direction,
  type Filters,
  type Query,
  type Sort,
  type View,
} from './activity-types.ts';

export const LIST_KEY = 'admin.sellers.seller-activity';

/** The document a saved filter holds: keys the page did not change are left out. */
export interface SavedPayload {
  readonly v: 1;
  readonly view: View;
  readonly filters?: Filters;
  readonly sort?: Sort;
  readonly direction?: Direction;
}

/** The document that saves what the list shows now. */
export function payloadOf(query: Query): SavedPayload {
  return {
    v: 1,
    view: query.view,
    ...(filterCount(query.filters) === 0 ? {} : { filters: query.filters }),
    ...(query.sort !== DEFAULT_QUERY.sort ? { sort: query.sort } : {}),
    ...(query.direction !== defaultDirection(query.sort) ? { direction: query.direction } : {}),
  };
}

/** The query a saved filter opens, on its first page; a value the list does not know is dropped. */
export function queryOf(payload: SavedPayload): Query {
  const sort = SORTS.find((value) => value === payload.sort) ?? DEFAULT_QUERY.sort;
  return {
    ...DEFAULT_QUERY,
    view: VIEWS.find((value) => value === payload.view) ?? DEFAULT_QUERY.view,
    filters: filtersOf(stringsOf(payload.filters)),
    sort,
    direction:
      payload.direction === 'asc' || payload.direction === 'desc'
        ? payload.direction
        : defaultDirection(sort),
  };
}
