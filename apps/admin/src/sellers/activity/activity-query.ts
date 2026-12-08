// The query string of the seller Activity list: what the view, search, filters, sort and page ask
// GET sellers/admin/:sellerId/activity for. `paging` names the Market's List paging setting; both
// modes send the page and the sort (Previous and next only gets no total back). The seller is in
// the path, never in the query.

import type { ListPagingMode } from '../../sales/cursor-paging.ts';
import { presetRange } from '../../sales/date-presets.ts';
import { SEARCH_MAX, SEARCH_TEXT, type Query } from './activity-types.ts';

export interface QueryContext {
  readonly paging: ListPagingMode;
  /** The IANA zone of the table's times; the date presets are read on its clock (ADR-0005). */
  readonly zone: string;
  readonly now: Date;
}

/** The search as the API takes it: allowed characters only, trimmed, at most 80; else empty. */
export function searchText(text: string): string {
  const clean = text.trim().slice(0, SEARCH_MAX).trim();
  return SEARCH_TEXT.test(clean) ? clean : '';
}

/** The keys that choose which rows the list holds (an export of "all matching" sends these). */
export function selectorParams(query: Query, context: QueryContext): URLSearchParams {
  const params = new URLSearchParams();
  params.set('view', query.view);
  const q = searchText(query.q);
  if (q !== '') params.set('q', q);
  if (query.filters.area !== undefined) params.set('area', query.filters.area);
  if (query.filters.when !== undefined) {
    const range = presetRange(query.filters.when, context.zone, context.now);
    if (range !== null) {
      params.set('from', range.from);
      params.set('to', range.to);
    }
  }
  return params;
}

export function queryString(query: Query, context: QueryContext): string {
  const params = selectorParams(query, context);
  params.set('sort', query.sort);
  params.set('direction', query.direction);
  params.set('paging', context.paging);
  params.set('page', String(query.page));
  params.set('pageSize', String(query.pageSize));
  return params.toString();
}
