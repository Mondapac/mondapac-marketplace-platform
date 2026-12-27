// The query string of the Held money list: what the view, search, filters, sort and page ask
// GET commission-payouts/admin/held-money for.

import type { ListPagingMode } from '../sales/cursor-paging.ts';
import { presetRange } from '../sales/date-presets.ts';
import { parseAmount } from '../wallet/money.ts';
import { SEARCH_MAX, SEARCH_MIN, type Query } from './held-money-types.ts';

/** The search as it is sent: control characters are spaces, at most 80 characters, trimmed. */
export function searchText(text: string): string {
  // eslint-disable-next-line no-control-regex
  const value = text.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
  return Array.from(value).slice(0, SEARCH_MAX).join('');
}

/** One character asks for nothing. */
export const tooShort = (text: string): boolean => {
  const { length } = Array.from(searchText(text));
  return length > 0 && length < SEARCH_MIN;
};

export interface QueryContext {
  readonly paging: ListPagingMode;
  /** The IANA zone of the table's times; the date presets are read on its clock (ADR-0005). */
  readonly zone: string;
  readonly now: Date;
  /** The currency of the amount filters, from the list's own answer; null: they are not sent. */
  readonly currency: string | null;
}

/** The keys that choose which rows the list holds (an export of "all matching" sends these). */
export function selectorParams(query: Query, context: QueryContext): URLSearchParams {
  const params = new URLSearchParams();
  if (query.view !== 'all') params.set('view', query.view);
  const q = searchText(query.q);
  if (q !== '' && !tooShort(q)) params.set('q', q);
  if (query.sellerId !== null) params.set('sellerId', query.sellerId);
  const { filters } = query;
  if (filters.reason !== undefined) params.set('reason', filters.reason);
  if (filters.scope !== undefined) params.set('scope', filters.scope);
  if (filters.since !== undefined) {
    const range = presetRange(filters.since, context.zone, context.now);
    if (range !== null) {
      params.set('from', range.from);
      params.set('to', range.to);
    }
  }
  for (const key of ['minAmount', 'maxAmount'] as const) {
    const step = filters[key];
    const minor =
      step === undefined || context.currency === null ? null : parseAmount(step, context.currency);
    if (minor?.ok) params.set(key, minor.minor);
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
