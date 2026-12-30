// The query string of the Stripe events list: what the view, search, filters, sort and page ask GET
// payments/admin/stripe-events for. Page numbers (List paging `pages`) send `page`, `pageSize`,
// `sort` and `direction`; Previous and next sends `limit` and `cursor` only, newest received first
// (the API refuses a sort beside a cursor).

import type { ListPagingMode } from '../../sales/cursor-paging.ts';
import { presetRange } from '../../sales/date-presets.ts';
import type { Query } from './events-list-types.ts';

/** An event, or what it is about, as the Stripe Dashboard shows it (`evt_`, `pi_`, `dp_`, `tr_`). */
const STRIPE_ID = /^(evt|pi|cs|dp|du|tr|acct)_[A-Za-z0-9_]{1,200}$/;

/** The search box takes one full id of Stripe, in its own case; other text is not sent. */
export type EventSearch =
  | { readonly kind: 'none' }
  | { readonly kind: 'not-an-id' }
  | { readonly kind: 'id'; readonly value: string };

export function eventSearchRoute(text: string): EventSearch {
  const typed = text.trim();
  if (typed === '') return { kind: 'none' };
  return STRIPE_ID.test(typed) ? { kind: 'id', value: typed } : { kind: 'not-an-id' };
}

export interface QueryContext {
  readonly paging: ListPagingMode;
  /** The IANA zone of the table's times; the date presets are read on its clock (ADR-0005). */
  readonly zone: string;
  readonly now: Date;
}

/** The keys that choose which rows the list holds (an export of "all matching" sends these). */
export function selectorParams(query: Query, context: QueryContext): URLSearchParams {
  const params = new URLSearchParams();
  // Always sent: without a view the API answers the ones that need attention.
  params.set('view', query.view);
  const route = eventSearchRoute(query.q);
  if (route.kind === 'id') params.set('q', route.value);
  const { kind, received } = query.filters;
  if (kind !== undefined) params.set('kind', kind);
  if (received !== undefined) {
    const range = presetRange(received, context.zone, context.now);
    if (range !== null) {
      params.set('from', range.from);
      params.set('to', range.to);
    }
  }
  return params;
}

export function queryString(query: Query, context: QueryContext): string {
  const params = selectorParams(query, context);
  if (context.paging === 'pages') {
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
