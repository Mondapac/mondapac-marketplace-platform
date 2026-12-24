// The Delivery costs query string: what the tab, search, filters, sort and page ask
// GET reporting/admin/deliveries for. Page numbers send `page`, `pageSize`, `sort` and
// `direction`; Previous and next sends `limit` and `cursor` only (the API refuses the mix).

import { PAGE_SIZE, cursorOf, type ListPagingMode } from '../cursor-paging.ts';
import { isDatePreset, presetDays } from '../date-presets.ts';
import { routeSearch } from '../search-route.ts';
import { FILTER_FIELDS, daysOf, type Query } from './delivery-costs-types.ts';

export interface QueryContext {
  readonly paging: ListPagingMode;
  /** The Market's IANA zone: a paid filter is in Market days, as in the report (ADR-0005). */
  readonly marketZone: string;
  readonly now: Date;
}

export function queryString(query: Query, context: QueryContext): string {
  const params = new URLSearchParams();
  const { filters } = query;
  if (query.tab !== 'all') params.set('tab', query.tab);
  for (const field of FILTER_FIELDS) {
    const value = filters[field];
    if (field !== 'paid' && value !== undefined) params.set(field, value);
  }
  const route = routeSearch(query.q);
  if (route.kind === 'q') params.set('q', route.value);
  else if (route.kind === 'search') params.set('search', route.value);
  if (query.sellerId !== null) params.set('sellerId', query.sellerId);
  if (filters.paid !== undefined) {
    const days = isDatePreset(filters.paid)
      ? presetDays(filters.paid, context.marketZone, context.now)
      : daysOf(filters.paid);
    if (days !== null && days.from !== '') params.set('from', days.from);
    if (days !== null && days.to !== '') params.set('to', days.to);
  }
  if (context.paging === 'pages') {
    params.set('page', String(query.page));
    params.set('pageSize', String(PAGE_SIZE));
    params.set('sort', query.sort);
    params.set('direction', query.direction);
  } else {
    params.set('limit', String(PAGE_SIZE));
    const cursor = cursorOf(query.cursors);
    if (cursor !== null) params.set('cursor', cursor);
  }
  return params.toString();
}
