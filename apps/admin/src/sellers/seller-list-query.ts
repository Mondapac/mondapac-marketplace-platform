// The query of the Sellers super list (list 15): the page's own state, and the two requests it
// makes. Both routes are POST with a closed JSON body (a search term never sits in a URL); the
// API validates.

import { cleanColumnIds } from '../sales/columns.ts';
import { MAP_FIELDS, hasMapFilter, mapBody, mapFiltersOf } from './seller-map-filters.ts';
import { TAX_CHECK_FILTERS, isStateTab, type Tab } from './types.ts';

export const SEARCH_MIN = 2;
export const SEARCH_MAX = 100;
export const PAGE_SIZES = [25, 50, 100] as const;
/** The export takes at most this many ticked ids. */
export const SELECT_MAX = 200;
/** The deepest row page numbers reach, the same on every list; deeper rows need a filter. */
export { MAX_PAGED_ROWS } from '@mondapac/ui';

export const FILTER_FIELDS = [
  'kind',
  'outsideArea',
  'taxCheck',
  ...MAP_FIELDS,
  'areaCode',
  'activityId',
  'ownRate',
] as const;
/** The `activityId` value of sellers that carry no business activity. */
export const NO_ACTIVITY = 'none';
export type FilterField = (typeof FILTER_FIELDS)[number];
/** A filter that is not set is left out; `outsideArea` and `ownRate` are "true" when set. */
export type Filters = Partial<Record<FilterField, string>>;

/** `tax-due` orders the open tax checks, so it goes with the `taxCheck` filter only. */
export const SORTS = ['queue', 'name', 'tax-due'] as const;
export type Sort = (typeof SORTS)[number];
export type Direction = 'asc' | 'desc';

export interface Query {
  readonly view: Tab;
  readonly q: string;
  readonly filters: Filters;
  readonly sort: Sort;
  readonly direction: Direction;
  readonly page: number;
  readonly pageSize: number;
}

/** The direction of a tab's own order: awaiting review the soonest answer due first, the rest newest
 * first. */
export const queueDirection = (view: Tab): Direction =>
  view === 'awaiting-review' ? 'asc' : 'desc';

/** The direction a sort starts in on a view. */
export const defaultDirection = (sort: Sort, view: Tab): Direction =>
  sort === 'queue' ? queueDirection(view) : 'asc';

export const DEFAULT_QUERY: Query = {
  view: 'all',
  q: '',
  filters: {},
  sort: 'queue',
  direction: 'desc',
  page: 1,
  pageSize: PAGE_SIZES[0],
};

/** A search shorter than the API takes is not sent (the box says why). */
export const searchOf = (q: string): string | undefined => {
  const text = q.trim();
  return text.length >= SEARCH_MIN ? text : undefined;
};

/**
 * The filters a view takes: kind on awaiting review, outside-area on incomplete, the tax check and
 * those of the seller map on all, area, activity and own commission rate on every file view.
 */
export function filtersFor(view: Tab, filters: Filters): Filters {
  if (isStateTab(view)) return {};
  return {
    ...(view === 'awaiting-review' && filters.kind !== undefined ? { kind: filters.kind } : {}),
    ...(view === 'incomplete' && filters.outsideArea !== undefined
      ? { outsideArea: filters.outsideArea }
      : {}),
    ...(view === 'all' && isTaxCheckFilter(filters.taxCheck) ? { taxCheck: filters.taxCheck } : {}),
    ...(view === 'all' ? mapFiltersOf(filters) : {}),
    ...(filters.areaCode !== undefined ? { areaCode: filters.areaCode } : {}),
    ...(filters.activityId !== undefined ? { activityId: filters.activityId } : {}),
    ...(filters.ownRate !== undefined ? { ownRate: filters.ownRate } : {}),
  };
}

const isTaxCheckFilter = (value: string | undefined): value is string =>
  TAX_CHECK_FILTERS.some((known) => known === value);

/** The sort of a query with these filters: the one of the tax checks needs their filter. */
const sortFor = (query: Query, filters: Filters): Pick<Query, 'sort' | 'direction'> =>
  query.sort === 'tax-due' && filters.taxCheck === undefined
    ? { sort: 'queue', direction: queueDirection(query.view) }
    : { sort: query.sort, direction: query.direction };

/**
 * New filters on a query, with the sort that goes with them: switching the tax check filter on puts
 * the most urgent seller first, and removing it takes its sort away.
 */
export function withFilters(
  query: Query,
  filters: Filters,
): Pick<Query, 'filters' | 'sort' | 'direction'> {
  const turnedOn =
    filters.taxCheck !== undefined &&
    query.filters.taxCheck === undefined &&
    query.sort === 'queue';
  return {
    filters,
    ...(turnedOn
      ? { sort: 'tax-due', direction: defaultDirection('tax-due', query.view) }
      : sortFor(query, filters)),
  };
}

/** How many filters are set; the period belongs to the map status beside it. */
export const filterCount = (filters: Filters): number =>
  FILTER_FIELDS.filter((field) => field !== 'period' && filters[field] !== undefined).length;

/** Whether the seller map answers the query: then only sellers on the map are listed. */
export const isMapQuery = (query: Query): boolean =>
  query.view === 'all' && hasMapFilter(query.filters);

/** A built-in tab opened from a saved tab: the list's defaults, on that tab. */
export const forView = (view: string): Query => ({
  ...DEFAULT_QUERY,
  view: view as Tab,
  direction: queueDirection(view as Tab),
});

/**
 * Another built-in tab with what still applies kept: a state tab takes no search, filter or name
 * sort and is newest first only; a file tab keeps the search, the area and a name sort.
 */
export function withView(current: Query, view: string): Query {
  const next = view as Tab;
  if (isStateTab(next)) {
    return { ...current, view: next, q: '', filters: {}, sort: 'queue', direction: 'desc' };
  }
  const filters = filtersFor(next, current.filters);
  const { sort, direction } = sortFor({ ...current, view: next }, filters);
  return {
    ...current,
    view: next,
    filters,
    sort,
    direction: sort === 'queue' ? queueDirection(next) : direction,
  };
}

/** A state tab has no search; one character keeps the search the query had (the box says why). */
export const withSearch = (current: Query, q: string): Query =>
  isStateTab(current.view) || (q !== '' && searchOf(q) === undefined) ? current : { ...current, q };

export const searchText = (current: Query): string => current.q;

/** The selector keys of the list and of an export. */
export function selectorBody(query: Query): Record<string, unknown> {
  const filters = filtersFor(query.view, query.filters);
  const q = isStateTab(query.view) ? undefined : searchOf(query.q);
  return {
    view: query.view,
    ...(filters.kind === undefined ? {} : { kind: filters.kind }),
    ...(filters.outsideArea === undefined ? {} : { outsideArea: filters.outsideArea === 'true' }),
    ...(filters.taxCheck === undefined ? {} : { taxCheck: filters.taxCheck }),
    ...(filters.areaCode === undefined ? {} : { areaCode: filters.areaCode }),
    ...(filters.activityId === undefined ? {} : { activityId: filters.activityId }),
    ...(filters.ownRate === undefined ? {} : { ownRate: filters.ownRate === 'true' }),
    ...(q === undefined ? {} : { q }),
    ...(isMapQuery(query) ? { map: mapBody(query.filters) } : {}),
    ...sortFor(query, filters),
  };
}

/** The list request: the selector, the sort, the Market's paging mode and the page. */
export function listBody(query: Query, paging: 'pages' | 'prev-next'): Record<string, unknown> {
  return { ...selectorBody(query), paging, page: query.page, pageSize: query.pageSize };
}

/** The columns an admin can hide, show and reorder; the store is always shown. */
export const OPTIONAL_COLUMNS = [
  'owner',
  'status',
  'due',
  'tax-check',
  'health',
  'area',
  'activity',
  'submitted',
  'changed',
  'commission-rate',
  'seller-id',
] as const;
export type OptionalColumn = (typeof OPTIONAL_COLUMNS)[number];
export const DEFAULT_COLUMNS: readonly OptionalColumn[] = [
  'owner',
  'status',
  'due',
  'health',
  'area',
  'activity',
  'submitted',
  'changed',
];

export const cleanColumns = (saved: readonly unknown[] | undefined): readonly OptionalColumn[] =>
  cleanColumnIds(saved, OPTIONAL_COLUMNS, DEFAULT_COLUMNS);

/**
 * The columns on show. While the list is filtered by the tax check, that column comes first and the day
 * an application is to be answered by, which these sellers do not have, is left out.
 */
export const columnsFor = (
  columns: readonly OptionalColumn[],
  filters: Filters,
  canSeeTaxChecks: boolean,
): readonly OptionalColumn[] => {
  if (!canSeeTaxChecks) return columns.filter((id) => id !== 'tax-check');
  return filters.taxCheck === undefined
    ? columns
    : ['tax-check', ...columns.filter((id) => id !== 'tax-check' && id !== 'due')];
};

/** The tax check of a row in a file: the problem, both answers and the day, each in its column. */
const TAX_EXPORT_COLUMNS = [
  'tax-check',
  'tax-seller-answer',
  'tax-register-answer',
  'tax-settle-by',
];

/** The optional columns of an export, as the API names them; the other columns are always in it. */
export const exportColumns = (columns: readonly OptionalColumn[]): string =>
  [
    ...(columns.includes('commission-rate') ? ['commission-rate'] : []),
    ...(columns.includes('seller-id') ? ['seller-id'] : []),
    ...(columns.includes('tax-check') ? TAX_EXPORT_COLUMNS : []),
  ].join(',');
