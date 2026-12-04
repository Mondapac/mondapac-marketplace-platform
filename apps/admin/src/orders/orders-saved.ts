// The saved filters of the order list (ordering, `ordering/admin/saved-filters`): the document a
// saved view keeps, and the two conversions between it and the page's own state.

import type { SavedViewProblem, SavedViewVisibility } from '@mondapac/ui';
import type { ApiFailure } from '../api/client.ts';
import {
  DEFAULT_QUERY,
  filtersOf,
  savedDays,
  sortIdOf,
  sortOf,
  sortOnTab,
  tabOfWord,
  type Query,
  type SortId,
} from './orders-query.ts';

/** The list the order page's saved views belong to. */
export const LIST_KEY = 'admin.ordering.orders';

/** The closed document of a saved view; keys the page does not set are left out. */
export interface SavedPayload {
  readonly v: 1;
  /** All, a stage chip, or one of the older status words (they still open). */
  readonly tab: string;
  readonly filters?: {
    readonly paymentState?: string;
    readonly fulfilment?: string;
    readonly from?: string;
    readonly to?: string;
    readonly deliveryMethod?: string;
    readonly attention?: string;
    readonly cancelKind?: string;
    readonly placed?: string;
    readonly paid?: string;
    readonly shipped?: string;
  };
  readonly sort?: SortId;
}

export interface SavedFilter {
  readonly id: string;
  readonly listKey: string;
  readonly name: string;
  readonly visibility: SavedViewVisibility;
  readonly payload: SavedPayload;
  readonly ownedByMe: boolean;
  readonly canManage: boolean;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface SavedFiltersAnswer {
  readonly items: readonly SavedFilter[];
  readonly canShare: boolean;
  readonly limits: { readonly perOwner: number; readonly shared: number };
}

/**
 * The document that saves what the page shows now. A preset such as "Last 7 days" is saved by its
 * name and worked out again each time the filter opens; only a custom range keeps calendar days.
 */
export function payloadOf(query: Query): SavedPayload {
  const { filters } = query;
  const days = filters.placed === undefined ? query.days : null;
  const conditions = {
    ...(filters.paymentState === undefined ? {} : { paymentState: filters.paymentState }),
    ...(filters.fulfilment === undefined ? {} : { fulfilment: filters.fulfilment }),
    ...(filters.deliveryMethod === undefined ? {} : { deliveryMethod: filters.deliveryMethod }),
    ...(filters.attention === undefined ? {} : { attention: filters.attention }),
    ...(filters.cancelKind === undefined ? {} : { cancelKind: filters.cancelKind }),
    ...(filters.placed === undefined ? {} : { placed: filters.placed }),
    ...(filters.paid === undefined ? {} : { paid: filters.paid }),
    ...(filters.shipped === undefined ? {} : { shipped: filters.shipped }),
    ...(days === null
      ? {}
      : {
          ...(days.from === undefined ? {} : { from: days.from }),
          ...(days.to === undefined ? {} : { to: days.to }),
        }),
  };
  const sort = sortIdOf(query.sort, query.direction);
  return {
    v: 1,
    // The Paid status has no chip: it is saved under its own word, which the list still opens.
    tab: query.status ?? query.tab,
    ...(Object.keys(conditions).length === 0 ? {} : { filters: conditions }),
    ...(sort === 'newest' ? {} : { sort }),
  };
}

/** The query a saved view opens: its tab, filters and sort, on the first page. */
export function queryOf(payload: SavedPayload): Query {
  const { from, to } = payload.filters ?? {};
  const { tab, status } = tabOfWord(payload.tab);
  const asked = sortOf(payload.sort ?? 'newest');
  // A saved status word (an older filter) opens the chip that replaced it.
  const query: Query = {
    ...DEFAULT_QUERY,
    tab,
    status,
    filters: filtersOf(
      Object.fromEntries(
        Object.entries(payload.filters ?? {}).filter(
          (entry): entry is [string, string] =>
            typeof entry[1] === 'string' && entry[0] !== 'from' && entry[0] !== 'to',
        ),
      ),
    ),
    days: savedDays(from, to),
    sort: asked.sort,
    direction: asked.direction,
  };
  // A queue chip opens soonest-deadline first unless the filter chose a sort of its own.
  return payload.sort === undefined ? { ...query, ...sortOnTab(query, tab) } : query;
}

/** What a refused save, rename or delete says (one message per cause). */
export function problemOf(failure: ApiFailure): SavedViewProblem {
  if (failure.code === 'saved-filter.name-taken') return 'name-taken';
  if (failure.code === 'saved-filter.limit-reached') return 'limit';
  if (failure.code === 'saved-filter.shared-limit-reached') return 'shared-limit';
  if (failure.status === 401 || failure.status === 403) return 'denied';
  if (failure.code === 'validation.failed') {
    return failure.details?.fields?.some((field) => field.path === 'name')
      ? 'name-empty'
      : 'unavailable';
  }
  return 'unavailable';
}
