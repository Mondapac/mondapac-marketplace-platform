// The Held money super list (accounting PR 2.2): the answer of GET commission-payouts/admin/held-money
// (apps/api commission-payouts held-money.dto.ts, `HeldMoneyPageBody`) and the list's own state.

import type { ListPagingMode } from '../sales/cursor-paging.ts';
import { isDatePreset, type DatePreset } from '../sales/date-presets.ts';
import { isAmountStep, type AmountStep } from '../payouts/list/payouts-list-types.ts';
import type { PayoutMoney } from '../payouts/types.ts';

export const VIEW_PERMISSION = 'commission-payouts.settlement.view';

export const PAGE_SIZES = [25, 50, 100] as const;
/** Rows that can be ticked one by one for an export (the API takes up to 200 keys). */
export const SELECTION_MAX = 200;
/** The deepest row page numbers reach, the same on every list; deeper rows need a filter. */
export { MAX_PAGED_ROWS } from '@mondapac/ui';
export const SEARCH_MIN = 2;
export const SEARCH_MAX = 80;

export const VIEWS = ['all', 'held', 'blocked', 'over-14-days'] as const;
export type View = (typeof VIEWS)[number];

export const SORTS = ['since', 'amount'] as const;
export type Sort = (typeof SORTS)[number];
export type Direction = 'asc' | 'desc';
/** The oldest money first; the largest amount first. */
export const defaultDirection = (sort: Sort = 'since'): Direction =>
  sort === 'since' ? 'asc' : 'desc';

/** Why money is held: the reasons of a hold, then those of a seller the run could not pay. */
export const REASONS = [
  'account-not-ready',
  'zone-missing',
  'below-minimum',
  'payouts-paused',
  'account-under-review',
  'second-factor-required',
  'business-id-recheck',
  'cooling-off',
  'dispute',
  'refund-pending',
  'admin-review',
  'bank-change',
  'seller-suspended',
] as const;
export type Reason = (typeof REASONS)[number];

export const SCOPES = ['seller', 'order'] as const;
export type Scope = (typeof SCOPES)[number];

export const ACCOUNT_STATES = [
  'remindable',
  'reminded-today',
  'in-review',
  'rejected',
  'cooling-off',
  'ready',
] as const;

export interface HeldRow {
  /** `hold:<hold id>` or `seller:<seller id>`. */
  readonly key: string;
  readonly kind: 'held' | 'blocked';
  readonly sellerId: string;
  readonly storeName: string | null;
  /** Null: the whole seller. */
  readonly sellerOrderId: string | null;
  /** Null when this admin cannot read orders: the id is shown. */
  readonly order: { readonly orderId: string; readonly reference: string } | null;
  readonly reason: string;
  readonly amount: PayoutMoney;
  readonly since: string;
  /** Another hold stops the same money. */
  readonly alsoStopped: boolean;
  readonly holdId: string | null;
  readonly origin: string | null;
  readonly disputeId: string | null;
  /** For `below-minimum`. */
  readonly minimum: PayoutMoney | null;
  /** For `account-not-ready` and `cooling-off`; null without the key. */
  readonly account: { readonly state: string; readonly coolingOffUntil: string | null } | null;
  readonly actions: readonly string[];
}

export type ViewCounts = Readonly<Record<View, number>>;

export interface HeldPage {
  readonly items: readonly HeldRow[];
  readonly counts: ViewCounts;
  /** The money of every row that matches, not only of this page. */
  readonly totalAmount: PayoutMoney;
  /** Null with Previous and next. */
  readonly total: number | null;
  readonly page: number;
  readonly pageSize: number;
  readonly paging: ListPagingMode;
  readonly hasNext: boolean;
  /** The store search matched more stores than it can carry. */
  readonly searchCapped: boolean;
  /** There are more rows than one answer reads. */
  readonly capped: boolean;
}

export const FILTER_FIELDS = ['reason', 'scope', 'since', 'minAmount', 'maxAmount'] as const;
export type FilterField = (typeof FILTER_FIELDS)[number];

/** Amounts are whole units of the Market currency, not minor. */
export interface Filters {
  readonly reason?: Reason;
  readonly scope?: Scope;
  readonly since?: DatePreset;
  readonly minAmount?: AmountStep;
  readonly maxAmount?: AmountStep;
}

export const filterCount = (filters: Filters): number => Object.keys(filters).length;

/** The filters a panel answer holds: only a known value of a known field. */
export function filtersOf(values: Readonly<Record<string, string | undefined>>): Filters {
  const reason = REASONS.find((value) => value === values['reason']);
  const scope = SCOPES.find((value) => value === values['scope']);
  const { since, minAmount, maxAmount } = values;
  return {
    ...(reason === undefined ? {} : { reason }),
    ...(scope === undefined ? {} : { scope }),
    ...(isDatePreset(since) ? { since } : {}),
    ...(isAmountStep(minAmount) ? { minAmount } : {}),
    ...(isAmountStep(maxAmount) ? { maxAmount } : {}),
  };
}

export interface Query {
  readonly view: View;
  /** The search box as typed: a seller id, an order reference or a part of the store name. */
  readonly q: string;
  readonly filters: Filters;
  /** One seller's money, from a link (`?sellerId=`); the panel has no picker for it. */
  readonly sellerId: string | null;
  readonly sort: Sort;
  readonly direction: Direction;
  readonly page: number;
  readonly pageSize: number;
}

export const DEFAULT_QUERY: Query = {
  view: 'all',
  q: '',
  filters: {},
  sellerId: null,
  sort: 'since',
  direction: 'asc',
  page: 1,
  pageSize: PAGE_SIZES[0],
};

export const isView = (value: unknown): value is View => VIEWS.some((view) => view === value);
