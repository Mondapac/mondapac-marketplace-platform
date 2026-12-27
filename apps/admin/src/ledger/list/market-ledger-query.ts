// What the Ledger page asks GET commission-payouts/admin/ledger for. The API lists the whole Market
// by date only: page numbers, other sorts and the narrow filters need a bound (a date filter, one
// seller or one order), so the page knows the same rule and never sends a query that is refused.

import { selectorParams as ledgerParams } from '../../commission/ledger/ledger-query.ts';
import { FIXED_SORT, type Filters } from '../../commission/ledger/ledger-list-types.ts';
import type { ListPagingMode } from '../../sales/cursor-paging.ts';
import { disputeSearchRoute, type DisputeSearch } from '../../disputes/list/disputes-query.ts';
import { DEFAULT_FILTERS, type MarketLedgerQuery } from './market-ledger-types.ts';

/** The search box works as on the Disputes list: a full id, an order reference or a store name. */
export const searchRoute: (text: string, canSeeOrders: boolean) => DisputeSearch =
  disputeSearchRoute;

const isOrder = (route: DisputeSearch) => route.kind === 'id' || route.kind === 'reference';

/** Whether the query names dates, one seller or one order. */
export const isBounded = (query: MarketLedgerQuery, canSeeOrders: boolean): boolean =>
  query.filters.recorded !== undefined ||
  query.sellerId !== null ||
  isOrder(searchRoute(query.q, canSeeOrders));

/** Whether the query narrows by a store name, a kind or an amount. */
const isNarrow = ({ filters, q }: MarketLedgerQuery, canSeeOrders: boolean): boolean =>
  filters.kind !== undefined ||
  filters.minAmount !== undefined ||
  filters.maxAmount !== undefined ||
  searchRoute(q, canSeeOrders).kind === 'store';

/** The query would be refused: it narrows the whole Market without a bound. */
export const needsBound = (query: MarketLedgerQuery, canSeeOrders: boolean): boolean =>
  !isBounded(query, canSeeOrders) && isNarrow(query, canSeeOrders);

/** Without its date filter the query would still be answered. */
export const canShowAllDates = (query: MarketLedgerQuery, canSeeOrders: boolean): boolean => {
  const { recorded, ...filters } = query.filters;
  return recorded !== undefined && !needsBound({ ...query, filters }, canSeeOrders);
};

/** Page numbers only when the Market has them and the query is bounded. */
export const pagingOf = (
  query: MarketLedgerQuery,
  paging: ListPagingMode,
  canSeeOrders: boolean,
): ListPagingMode => (isBounded(query, canSeeOrders) ? paging : 'prev-next');

/**
 * The query with another search text. A full order reference or id is looked for on all dates: the
 * date filter the list opened with goes, one the admin chose stays.
 */
export function withSearchText(
  query: MarketLedgerQuery,
  text: string,
  canSeeOrders: boolean,
): MarketLedgerQuery {
  const route = searchRoute(text, canSeeOrders);
  if (route.kind === 'too-short') return query;
  const { recorded, ...others } = query.filters;
  const allDates = isOrder(route) && recorded === DEFAULT_FILTERS.recorded;
  // A store name after an order would have no bound left: the dates the order search took off return.
  const datesBack =
    route.kind === 'store' &&
    isOrder(searchRoute(query.q, canSeeOrders)) &&
    recorded === undefined &&
    query.sellerId === null;
  const filters = allDates
    ? others
    : datesBack
      ? { ...query.filters, ...DEFAULT_FILTERS }
      : query.filters;
  return { ...query, q: text, cursors: [], filters };
}

export interface MarketQueryContext {
  readonly paging: ListPagingMode;
  readonly zone: string;
  /** The currency of the amount steps; null while no row has said it: no amount is sent. */
  readonly currency: string | null;
  readonly now: Date;
  readonly canSeeOrders: boolean;
}

/** The keys that choose which rows the list holds (an export of "all matching" sends these). */
export function selectorParams(
  query: MarketLedgerQuery,
  context: MarketQueryContext,
): URLSearchParams {
  const route = searchRoute(query.q, context.canSeeOrders);
  const { currency } = context;
  // An amount step means nothing before the currency is known.
  const filters: Filters =
    currency === null
      ? Object.fromEntries(
          Object.entries(query.filters).filter(([name]) => !name.endsWith('Amount')),
        )
      : query.filters;
  const params = ledgerParams(
    { ...query, filters },
    { ...context, currency: currency ?? '' },
    route.kind === 'id' || route.kind === 'reference' ? route.value : '',
  );
  if (route.kind === 'store') params.set('search', route.value);
  if (query.sellerId !== null) params.set('sellerId', query.sellerId);
  return params;
}

/** What a saved filter of the query keeps: neither the search text nor the seller. */
export const savedPart = (query: MarketLedgerQuery): MarketLedgerQuery => ({
  ...query,
  q: '',
  sellerId: null,
});

/** The sort of the rows on show: newest recorded first with Previous and next. */
export const sortOf = (query: MarketLedgerQuery, paging: ListPagingMode) =>
  paging === 'pages'
    ? { sort: query.sort, direction: query.direction }
    : { sort: FIXED_SORT, direction: 'desc' as const };

export function queryString(query: MarketLedgerQuery, context: MarketQueryContext): string {
  const params = selectorParams(query, context);
  if (pagingOf(query, context.paging, context.canSeeOrders) === 'pages') {
    params.set('sort', query.sort);
    params.set('direction', query.direction);
    params.set('page', String(query.page));
    params.set('pageSize', String(query.pageSize));
  } else {
    params.set('limit', String(query.pageSize));
    const cursor = query.cursors[query.cursors.length - 1];
    if (cursor !== undefined) params.set('cursor', cursor);
  }
  return params.toString();
}
