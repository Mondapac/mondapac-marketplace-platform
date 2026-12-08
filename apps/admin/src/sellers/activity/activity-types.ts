// The Activity tab of the seller page (seller page v2, phase 9) as a super list: the answer of
// GET sellers/admin/:sellerId/activity (apps/api seller-activity-flow.ts) and the list's own state.
// Who, which action, which fields and when: never a value or a reason text.

import type { ListPagingMode } from '../../sales/cursor-paging.ts';
import { isDatePreset, type DatePreset } from '../../sales/date-presets.ts';

/** The protected key of the tab (sellers.seller-activity.view): only the Platform Administrator. */
export const SELLER_ACTIVITY_PERMISSION = 'sellers.seller-activity.view';

export const PAGE_SIZES = [25, 50, 100] as const;
/** Rows that can be ticked one by one for an export (the API takes up to 200 ids). */
export const SELECTION_MAX = 200;
/** The API's longest search text. */
export const SEARCH_MAX = 80;
/** What the search box may hold: letters, digits, spaces, dots and hyphens. */
export const SEARCH_TEXT = /^[A-Za-z0-9 .-]{1,80}$/;

/** Every row, the rows a person did, the rows the platform did on its own. */
export const VIEWS = ['all', 'people', 'system'] as const;
export type View = (typeof VIEWS)[number];

export const AREAS = [
  'access',
  'store',
  'money',
  'delivery',
  'plan',
  'offer-review',
  'goals',
] as const;
export type Area = (typeof AREAS)[number];

export const SORTS = ['occurred', 'action'] as const;
export type Sort = (typeof SORTS)[number];
export type Direction = 'asc' | 'desc';
/** Newest first; the action A to Z. */
export const defaultDirection = (sort: Sort): Direction => (sort === 'action' ? 'asc' : 'desc');

export type ActorKind = 'staff' | 'person' | 'system' | 'sign-up';

export interface ActivityRow {
  readonly id: string;
  readonly occurredAt: string;
  readonly actor: { readonly kind: ActorKind; readonly name: string | null };
  readonly actingAs: boolean;
  readonly action: string;
  readonly area: Area;
  readonly fields: readonly string[];
}

export type ActivityCounts = Readonly<Record<View, number>>;

export interface ActivityPage {
  readonly items: readonly ActivityRow[];
  /** Null with Previous and next. */
  readonly total: number | null;
  readonly page: number;
  readonly pageSize: number;
  readonly paging: ListPagingMode;
  readonly hasNext: boolean;
  readonly counts: ActivityCounts;
}

export const FILTER_FIELDS = ['area', 'when'] as const;
export type FilterField = (typeof FILTER_FIELDS)[number];

export interface Filters {
  readonly area?: Area;
  readonly when?: DatePreset;
}

export const filterCount = (filters: Filters): number => Object.keys(filters).length;

/** The filters a panel answer (or a saved filter) holds: only a known value of a known field. */
export function filtersOf(values: Readonly<Record<string, string | undefined>>): Filters {
  const area = AREAS.find((value) => value === values['area']);
  const when = values['when'];
  return {
    ...(area === undefined ? {} : { area }),
    ...(isDatePreset(when) ? { when } : {}),
  };
}

export interface Query {
  readonly view: View;
  /** The search box as sent: words of the action (letters, digits, spaces, dots, hyphens). */
  readonly q: string;
  readonly filters: Filters;
  readonly sort: Sort;
  readonly direction: Direction;
  readonly page: number;
  readonly pageSize: number;
}

export const DEFAULT_QUERY: Query = {
  view: 'all',
  q: '',
  filters: {},
  sort: 'occurred',
  direction: 'desc',
  page: 1,
  pageSize: PAGE_SIZES[0],
};

/**
 * The words of an action code: `commission-payouts.commission-rate.set` reads "Commission rate
 * set". The module part is left out (the Area column says where it belongs).
 */
export function actionWords(action: string): string {
  const words = action.split('.').slice(1).join(' ').replace(/-/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** A field name as words: `holdDaysCarrier` reads "hold days carrier". */
export function fieldWords(field: string): string {
  return field
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[-_]/g, ' ')
    .toLowerCase();
}
