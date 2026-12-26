// The admin order list's query: what the tab, search, filters, sort and page ask
// GET ordering/admin/orders for. The list always asks for an offset page (`page`, with `paging`
// from the Market's List paging setting): page numbers get the total, Previous and next gets
// `hasNext`. The days of a filter are read on the clock of the list's zone (ADR-0005).

import { DAY, startOfDay } from '../sales/day-start.ts';
import { isDatePreset, presetRange, todayIn, type DatePreset } from '../sales/date-presets.ts';
import { routeSearch } from '../sales/search-route.ts';
import {
  CANCEL_KINDS,
  DELIVERY_ATTENTIONS,
  DELIVERY_METHODS,
} from '../sales/shipments/shipments-types.ts';
import { STAGE_CHIPS } from './types.ts';

/**
 * The views of the list: every order, then one chip per stage (grouped by the groups bar). A chip
 * keeps an order with at least one part in the stage, so an order can be in two chips.
 */
export const TABS = ['all', ...STAGE_CHIPS] as const;
export type Tab = (typeof TABS)[number];

/** The status words of links and filters saved before the chips: the chip that replaced each. */
const LEGACY_TABS: Readonly<Record<string, Tab>> = {
  'pending-payment': 'awaiting-payment',
  cancelled: 'cancelled',
};
/** `confirmed` (Paid) has no chip: it stays a status filter on All. */
export const LEGACY_STATUS = 'confirmed';
export type LegacyStatus = typeof LEGACY_STATUS;

/** The tab and status a stored or linked word means; All when it is none of them. */
export function tabOfWord(word: string | undefined): {
  readonly tab: Tab;
  readonly status: LegacyStatus | null;
} {
  if (word === LEGACY_STATUS) return { tab: 'all', status: LEGACY_STATUS };
  const tab =
    TABS.find((value) => value === word) ?? (word === undefined ? undefined : LEGACY_TABS[word]);
  return { tab: tab ?? 'all', status: null };
}

export type ListPaging = 'pages' | 'prev-next';

export const PAGE_SIZE = 25;
/** The deepest row page numbers reach, the same on every list; deeper rows need a filter. */
export { MAX_PAGED_ROWS } from '@mondapac/ui';

export const PAYMENT_FILTERS = ['none', 'authorised', 'captured', 'voided'] as const;
export const FULFILMENT_FILTERS = ['to-ship', 'shipped', 'delivered'] as const;
export const FILTER_FIELDS = [
  'paymentState',
  'fulfilment',
  'placed',
  'deliveryMethod',
  'attention',
  'cancelKind',
  'paid',
  'shipped',
] as const;
export { CANCEL_KINDS, DELIVERY_ATTENTIONS, DELIVERY_METHODS };
export type FilterField = (typeof FILTER_FIELDS)[number];

/** The saved filter's sort ids, kept as the saved documents hold them. */
export const SORTS = ['newest', 'oldest', 'total-high', 'total-low', 'accept-by', 'ready'] as const;
export type SortId = (typeof SORTS)[number];

export const SORT_FIELDS = ['created', 'total', 'accept-by', 'ready'] as const;
export type SortField = (typeof SORT_FIELDS)[number];
export type Direction = 'asc' | 'desc';

const SORT_PARAMS: Readonly<Record<SortId, { sort: SortField; direction: Direction }>> = {
  newest: { sort: 'created', direction: 'desc' },
  oldest: { sort: 'created', direction: 'asc' },
  'total-high': { sort: 'total', direction: 'desc' },
  'total-low': { sort: 'total', direction: 'asc' },
  // The queues: the soonest deadline first (the order's nearest open acceptance or ready mark).
  'accept-by': { sort: 'accept-by', direction: 'asc' },
  ready: { sort: 'ready', direction: 'asc' },
};

export const sortOf = (id: SortId) => SORT_PARAMS[id];

export function sortIdOf(sort: SortField, direction: Direction): SortId {
  return (
    SORTS.find((id) => SORT_PARAMS[id].sort === sort && SORT_PARAMS[id].direction === direction) ??
    'newest'
  );
}

/** Times start newest first and the total highest first; the queues open oldest first (`sortOnTab`). */
export const defaultDirection = (): Direction => 'desc';

/** The conditions of the filter panel; each is one value. */
export interface Filters {
  readonly paymentState?: string;
  readonly fulfilment?: string;
  /** A preset of the day the order was placed; worked out at each load. */
  readonly placed?: DatePreset;
  /** The part filters of Shipments: one part of the order must meet each of them (with the chip). */
  readonly deliveryMethod?: (typeof DELIVERY_METHODS)[number];
  readonly attention?: (typeof DELIVERY_ATTENTIONS)[number];
  readonly cancelKind?: (typeof CANCEL_KINDS)[number];
  readonly paid?: DatePreset;
  readonly shipped?: DatePreset;
}

/** Calendar days (yyyy-mm-dd, both included) of a saved filter or a range typed in a link. */
export type DayRange =
  | {
      /** The first day; the range may stop at `to` or run on without an upper bound. */
      readonly from: string;
      readonly to?: string;
    }
  | {
      /** The last day; a range with no `from` runs up to it with no lower bound. */
      readonly from?: undefined;
      readonly to: string;
    };

export interface Query {
  readonly tab: Tab;
  /** The old Paid status (`?status=confirmed`), a chip that can be removed; only on All. */
  readonly status: LegacyStatus | null;
  /** One seller's orders, from a link (`?sellerId=`); the panel has no picker for it. */
  readonly sellerId: string | null;
  /** What was typed, trimmed. */
  readonly q: string;
  readonly filters: Filters;
  /** A custom range of placed days (from a saved filter); a `placed` preset replaces it. */
  readonly days: DayRange | null;
  readonly sort: SortField;
  readonly direction: Direction;
  readonly page: number;
}

export const DEFAULT_QUERY: Query = {
  tab: 'all',
  status: null,
  sellerId: null,
  q: '',
  filters: {},
  days: null,
  sort: 'created',
  direction: 'desc',
  page: 1,
};

export const filterCount = (query: Query): number =>
  Object.keys(query.filters).length +
  (query.days !== null && query.filters.placed === undefined ? 1 : 0) +
  (query.status === null ? 0 : 1) +
  (query.sellerId === null ? 0 : 1);

/** The filters a panel answer holds: only a known value of a known field. */
export function filtersOf(values: Readonly<Record<string, string>>): Filters {
  const next: {
    -readonly [K in keyof Filters]: Filters[K];
  } = {};
  const payment = PAYMENT_FILTERS.find((value) => value === values['paymentState']);
  if (payment !== undefined) next.paymentState = payment;
  const fulfilment = FULFILMENT_FILTERS.find((value) => value === values['fulfilment']);
  if (fulfilment !== undefined) next.fulfilment = fulfilment;
  const placed = values['placed'];
  if (isDatePreset(placed)) next.placed = placed;
  const method = DELIVERY_METHODS.find((value) => value === values['deliveryMethod']);
  if (method !== undefined) next.deliveryMethod = method;
  const attention = DELIVERY_ATTENTIONS.find((value) => value === values['attention']);
  if (attention !== undefined) next.attention = attention;
  const cancelKind = CANCEL_KINDS.find((value) => value === values['cancelKind']);
  if (cancelKind !== undefined) next.cancelKind = cancelKind;
  const paid = values['paid'];
  if (isDatePreset(paid)) next.paid = paid;
  const shipped = values['shipped'];
  if (isDatePreset(shipped)) next.shipped = shipped;
  return next;
}

const QUEUE_SORTS: Partial<Record<Tab, SortField>> = {
  'awaiting-acceptance': 'accept-by',
  'pickup-waiting': 'ready',
};

/**
 * The queues open soonest deadline first: Awaiting acceptance by its accept-by time, Pickup waiting
 * by the oldest ready mark. Leaving a queue goes back to the default when the sort on show was a
 * queue's own; a sort the admin chose stays.
 */
export function sortOnTab(
  query: Pick<Query, 'sort' | 'direction'>,
  tab: Tab,
): Pick<Query, 'sort' | 'direction'> {
  const isQueueSort = Object.values(QUEUE_SORTS).some(
    (sort) => query.sort === sort && query.direction === 'asc',
  );
  const isDefault =
    isQueueSort ||
    (query.sort === DEFAULT_QUERY.sort && query.direction === DEFAULT_QUERY.direction);
  const queueSort = QUEUE_SORTS[tab];
  if (queueSort !== undefined) {
    return isDefault ? { sort: queueSort, direction: 'asc' } : query;
  }
  return isQueueSort
    ? { sort: DEFAULT_QUERY.sort, direction: DEFAULT_QUERY.direction }
    : { sort: query.sort, direction: query.direction };
}

/**
 * The calendar days (both included) a preset means on the clock of `zone` at `now`, for a saved
 * filter, which keeps days and not the name of the preset. Null for a zone this runtime lacks.
 */
export function presetDays(preset: DatePreset, zone: string, now: Date): DayRange | null {
  const range = presetRange(preset, zone, now);
  const today = todayIn(zone, now);
  if (range === null || today === null) return null;
  const toDay = (instant: string): string | null => {
    // The day of an instant on the zone's clock: the same reading as `todayIn`.
    return todayIn(zone, new Date(instant));
  };
  const from = toDay(range.from);
  const lastInstant = new Date(new Date(range.to).getTime() - 1).toISOString();
  const to = toDay(lastInstant);
  return from === null || to === null ? null : { from, to };
}

/** True when both days are set and `to` is before `from`: the filter would match nothing. */
export const rangeIsBackwards = (days: DayRange | null): boolean =>
  days !== null &&
  days.from !== undefined &&
  days.to !== undefined &&
  DAY.test(days.from) &&
  DAY.test(days.to) &&
  days.to < days.from;

export interface QueryContext {
  readonly paging: ListPaging;
  /** The IANA zone the days are read in (the holder's own, else the Market's; ADR-0005). */
  readonly zone: string;
  readonly now: Date;
}

export function queryString(query: Query, context: QueryContext): string {
  const params = new URLSearchParams();
  const { filters } = query;
  if (query.tab !== 'all') params.set('stage', query.tab);
  if (query.status !== null) params.set('status', query.status);
  if (query.sellerId !== null) params.set('sellerId', query.sellerId);
  if (filters.paymentState !== undefined) params.set('paymentState', filters.paymentState);
  if (filters.fulfilment !== undefined) params.set('fulfilment', filters.fulfilment);
  if (filters.deliveryMethod !== undefined) params.set('deliveryMethod', filters.deliveryMethod);
  if (filters.attention !== undefined) params.set('attention', filters.attention);
  if (filters.cancelKind !== undefined) params.set('cancelKind', filters.cancelKind);
  for (const [preset, names] of [
    [filters.paid, ['paidFrom', 'paidTo']],
    [filters.shipped, ['shippedFrom', 'shippedTo']],
  ] as const) {
    const range = preset === undefined ? null : presetRange(preset, context.zone, context.now);
    if (range !== null) {
      params.set(names[0], range.from);
      params.set(names[1], range.to);
    }
  }
  const route = routeSearch(query.q);
  if (route.kind === 'q') params.set('q', route.value);
  else if (route.kind === 'search') params.set('search', route.value);
  if (filters.placed !== undefined) {
    const range = presetRange(filters.placed, context.zone, context.now);
    if (range !== null) {
      params.set('from', range.from);
      params.set('to', range.to);
    }
  } else if (query.days !== null) {
    // A range may have one bound only: the request then sends just that one.
    const from = query.days.from === undefined ? null : startOfDay(query.days.from, context.zone);
    // The last day is included: the API's `to` is the first instant after it.
    const to = query.days.to === undefined ? null : startOfDay(query.days.to, context.zone, 1);
    if (from !== null) params.set('from', from);
    if (to !== null) params.set('to', to);
  }
  params.set('page', String(query.page));
  params.set('pageSize', String(PAGE_SIZE));
  params.set('paging', context.paging);
  params.set('sort', query.sort);
  params.set('direction', query.direction);
  return params.toString();
}

/** The words around a day range; the app supplies them translated (next-intl, `orders.days.*`). */
export interface DaysWords {
  readonly range: (from: string, to: string) => string;
  readonly from: (day: string) => string;
  readonly until: (day: string) => string;
}

/** The days a query holds, named in words for a chip or a saved filter ("2026-10-01 to 2026-10-31"). */
export const daysLabel = (days: DayRange, words: DaysWords): string => {
  if (days.from !== undefined && days.to !== undefined) {
    return days.from === days.to ? days.from : words.range(days.from, days.to);
  }
  if (days.from !== undefined) return words.from(days.from);
  return words.until(days.to);
};

/** The range a saved document holds: only the bounds that are set; null when none is. */
export function savedDays(from: string | undefined, to: string | undefined): DayRange | null {
  const first = from === undefined || from === '' ? undefined : from;
  const last = to === undefined || to === '' ? undefined : to;
  if (first === undefined) return last === undefined ? null : { to: last };
  return last === undefined ? { from: first } : { from: first, to: last };
}

/**
 * The query a link opens the Orders list on (`/orders?status=confirmed&fulfilment=to-ship`, or `/orders?tab=awaiting-acceptance`): a
 * dashboard card links here with the status tab, the payment and shipping filters, a placed-day
 * preset (`placed=last-7-days`) or a day range (`from`/`to`, yyyy-mm-dd, both included). Values
 * the list does not know are dropped, so a stale link opens the plain list and never errors.
 */
export function queryFromParams(params: Readonly<Record<string, string | undefined>>): Query {
  // `tab` is a chip (a Shipments link's word); `status` is the older status link.
  const fromTab = tabOfWord(params['tab']);
  const fromStatus = tabOfWord(params['status']);
  const { tab, status } = fromTab.tab !== 'all' ? fromTab : fromStatus;
  const filters = filtersOf(
    Object.fromEntries(
      FILTER_FIELDS.flatMap((field) => {
        const value = params[field];
        return value === undefined ? [] : [[field, value] as const];
      }),
    ),
  );
  const valid = (value: string | undefined): string | undefined =>
    value !== undefined && startOfDay(value, 'UTC') !== null ? value : undefined;
  const days =
    filters.placed === undefined ? savedDays(valid(params['from']), valid(params['to'])) : null;
  const seller = params['sellerId'];
  const query: Query = {
    ...DEFAULT_QUERY,
    tab,
    status,
    sellerId: seller !== undefined && UUID.test(seller) ? seller.toLowerCase() : null,
    filters,
    days,
  };
  return { ...query, ...sortOnTab(query, tab) };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
