// Saved filters of the Money checks list (list key `admin.commission-payouts.money-differences`, generic routes
// of the lists module): the closed document a saved filter keeps and the two conversions between it
// and the list's own query. The search text, the seller of a link, paging and columns are never saved.

import type { ListPagingMode } from '../../sales/cursor-paging.ts';
import { stringsOf } from '../../sales/sales-saved.ts';
import {
  DEFAULT_QUERY,
  SORTS,
  defaultDirection,
  filterCount,
  filtersOf,
  isView,
  type Direction,
  type Filters,
  type Query,
  type Sort,
  type View,
} from './differences-list-types.ts';

export const LIST_KEY = 'admin.commission-payouts.money-differences';

/** The document a saved filter holds: a sort is kept only when it is not the list's own. */
export interface SavedPayload {
  readonly v: 1;
  readonly view: View;
  readonly filters?: Filters;
  readonly sort?: Sort;
  readonly direction?: Direction;
}

/** Whether the list is sorted another way than it opens. */
export const sortedOtherwise = (query: Query): boolean =>
  query.sort !== DEFAULT_QUERY.sort || query.direction !== DEFAULT_QUERY.direction;

/** The document that saves what the list shows now (Previous and next has one fixed sort). */
export function payloadOf(query: Query, paging: ListPagingMode): SavedPayload {
  return {
    v: 1,
    view: query.view,
    ...(filterCount(query.filters) === 0 ? {} : { filters: query.filters }),
    ...(paging === 'pages' && sortedOtherwise(query)
      ? { sort: query.sort, direction: query.direction }
      : {}),
  };
}

/** The query a saved filter opens, on its first page; a value the list does not know is dropped. */
export function queryOf(payload: SavedPayload): Query {
  const sort = SORTS.find((value) => value === payload.sort) ?? DEFAULT_QUERY.sort;
  return {
    ...DEFAULT_QUERY,
    view: isView(payload.view) ? payload.view : DEFAULT_QUERY.view,
    filters: filtersOf(stringsOf(payload.filters)),
    sort,
    direction: payload.direction ?? defaultDirection(sort),
  };
}
