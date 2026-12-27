// Saved filters of the Sellers list (list key `admin.sellers.list`, registered by the lists
// module): the closed document a saved filter keeps and the two conversions between it and the
// page's query. The page wires them to `useSavedFilters(LIST_KEY)` and the views bar `manage`, as
// the queue lists do. The search text and a postcode are never saved.

import { stringsOf } from '../sales/sales-saved.ts';
import {
  DEFAULT_QUERY,
  SORTS,
  filtersFor,
  defaultDirection,
  type Direction,
  type Filters,
  type Query,
  type Sort,
} from './seller-list-query.ts';
import { MAP_FIELDS } from './seller-map-filters.ts';
import { TABS, type Tab } from './types.ts';

export const LIST_KEY = 'admin.sellers.list';

/** The document a saved filter holds: keys the page did not change are left out. */
export interface SavedPayload {
  readonly v: 1;
  readonly view: Tab;
  readonly filters?: Omit<Filters, 'postcode' | 'outsideArea' | 'ownRate'> & {
    readonly outsideArea?: true;
    readonly ownRate?: true;
  };
  readonly sort?: Sort;
  readonly direction?: Direction;
}

/** The filters a saved filter keeps: everything but a postcode, which is never written down. */
function savedFiltersOf(query: Query): Omit<Filters, 'postcode'> {
  const kept = { ...filtersFor(query.view, query.filters) };
  delete kept.postcode;
  return kept;
}

/** Whether the page shows anything a saved filter could keep. */
export function somethingToSave(query: Query): boolean {
  return (
    query.view !== DEFAULT_QUERY.view ||
    Object.keys(savedFiltersOf(query)).length > 0 ||
    query.sort !== DEFAULT_QUERY.sort ||
    query.direction !== defaultDirection(query.sort, query.view)
  );
}

export function payloadOf(query: Query): SavedPayload {
  const { outsideArea, ownRate, ...words } = savedFiltersOf(query);
  // The API keeps these two as flags, not as words.
  const filters = {
    ...words,
    ...(outsideArea === undefined ? {} : { outsideArea: true as const }),
    ...(ownRate === undefined ? {} : { ownRate: true as const }),
  };
  return {
    v: 1,
    view: query.view,
    ...(Object.keys(filters).length === 0 ? {} : { filters }),
    ...(query.sort !== DEFAULT_QUERY.sort ? { sort: query.sort } : {}),
    ...(query.direction !== defaultDirection(query.sort, query.view)
      ? { direction: query.direction }
      : {}),
  };
}

/** The query a saved filter opens, on its first page; a value the page does not know is dropped. */
export function queryOf(payload: SavedPayload): Query {
  const view = TABS.find((value) => value === payload.view) ?? DEFAULT_QUERY.view;
  const strings = stringsOf(payload.filters);
  const filters: Filters = filtersFor(view, {
    ...(strings['kind'] === undefined ? {} : { kind: strings['kind'] }),
    ...(payload.filters?.outsideArea === true ? { outsideArea: 'true' } : {}),
    ...(payload.filters?.ownRate === true ? { ownRate: 'true' } : {}),
    ...(strings['taxCheck'] === undefined ? {} : { taxCheck: strings['taxCheck'] }),
    ...Object.fromEntries(
      MAP_FIELDS.flatMap((field) => {
        const value = strings[field];
        return field === 'postcode' || value === undefined ? [] : [[field, value]];
      }),
    ),
    ...(strings['areaCode'] === undefined ? {} : { areaCode: strings['areaCode'] }),
    ...(strings['activityId'] === undefined ? {} : { activityId: strings['activityId'] }),
  });
  const known = SORTS.find((value) => value === payload.sort) ?? DEFAULT_QUERY.sort;
  const sort = known === 'tax-due' && filters.taxCheck === undefined ? DEFAULT_QUERY.sort : known;
  const direction: Direction =
    payload.direction === 'asc' || payload.direction === 'desc'
      ? payload.direction
      : defaultDirection(sort, view);
  return { ...DEFAULT_QUERY, view, filters, sort, direction };
}
