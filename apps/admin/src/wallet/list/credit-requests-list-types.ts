// The Credit requests super list (list 24): the answer of GET wallet/admin/credit-requests (apps/api
// wallet admin-credit.dto.ts, `CreditListBody`) and the list's own state.

import { isDatePreset, type DatePreset } from '../../sales/date-presets.ts';
import { CREDIT_REASONS, type AdminCredit } from '../types.ts';

export const PAGE_SIZES = [25, 50, 100] as const;
/** Rows that can be ticked one by one for an export (the API takes up to 200 ids). */
export const SELECTION_MAX = 200;
/** The deepest row page numbers reach, the same on every list; deeper rows need a filter. */
export { MAX_PAGED_ROWS } from '@mondapac/ui';
/** The API's limits of a search by name or email (`CREDIT_SEARCH`); an id is shorter. */
export const SEARCH_MIN = 2;
export const SEARCH_MAX = 80;

/** The views (tabs): the older queue's three, then every request. */
export const VIEWS = ['pending', 'decided', 'granted', 'all'] as const;
export type View = (typeof VIEWS)[number];
export const isView = (value: unknown): value is View => VIEWS.some((view) => view === value);

export const SORTS = ['requested', 'amount', 'expires', 'decided'] as const;
export type Sort = (typeof SORTS)[number];
export type Direction = 'asc' | 'desc';
/** The expiry sort starts with the nearest expiry; the others newest (or largest) first. */
export const defaultDirection = (sort: Sort): Direction => (sort === 'expires' ? 'asc' : 'desc');

/** The row actions the API names, in the order of the menu; one it does not know is ignored. */
export const ROW_ACTIONS = ['open', 'approve', 'reject', 'take-back'] as const;
export type RowAction = (typeof ROW_ACTIONS)[number];

export interface CreditListRow extends AdminCredit {
  /** The customer's name and sign-in email; null when unknown or not for this admin. */
  readonly customerName?: string | null;
  readonly customerEmail?: string | null;
  /** The admins' names; null when unknown. */
  readonly requestedByName?: string | null;
  readonly decidedByName?: string | null;
  /** What is left of a credit that was given (not spent, on hold or expired); null before that. */
  readonly left: string | null;
  /** What admins took back of it; "0" when nothing. */
  readonly takenBack: string;
  readonly actions: readonly string[];
}

export type ViewCounts = Readonly<Record<View, number>>;

export interface CreditListPage {
  readonly entries: readonly CreditListRow[];
  readonly counts: ViewCounts;
  /** Page numbers only; null with Previous and next. */
  readonly total: number | null;
  readonly page: number | null;
  readonly pageSize: number;
  /** Previous and next: the cursor of the next page, null on the last one. */
  readonly nextCursor: string | null;
  /**
   * Whether the customers' names are in the rows: `hidden` for an admin who may not see them (a
   * search by name then finds nothing), `unavailable` when they could not be read just now.
   */
  readonly names?: 'shown' | 'hidden' | 'unavailable';
  /** More customers match the words than one search looks at: some requests may be missing. */
  readonly searchCapped?: boolean;
}

export const FILTER_FIELDS = [
  'status',
  'reason',
  'approvalReason',
  'requestedBy',
  'requested',
] as const;
export type FilterField = (typeof FILTER_FIELDS)[number];

/** One status inside the view (the API's `status`). */
export const STATUSES = ['granted', 'pending', 'approved', 'rejected', 'expired'] as const;
export type StatusFilter = (typeof STATUSES)[number];

/** The statuses each view holds: the API refuses a status outside the view asked for. */
export const VIEW_STATUSES: Readonly<Record<View, readonly StatusFilter[]>> = {
  pending: ['pending'],
  decided: ['approved', 'rejected', 'expired'],
  granted: ['granted'],
  all: STATUSES,
};

export const REASONS = CREDIT_REASONS;
export type ReasonFilter = (typeof REASONS)[number];

/** Why a request needed a second admin (the API's `approvalReason`). */
export const APPROVAL_REASONS = ['issue-cap', 'daily-cap'] as const;
export type ApprovalReasonFilter = (typeof APPROVAL_REASONS)[number];

/** The only "requested by" choice: the caller, sent as `requestedBy=me`. */
export const REQUESTED_BY = ['me'] as const;
export type RequestedByFilter = (typeof REQUESTED_BY)[number];

/** The conditions of the filter panel; each is one value. */
export interface Filters {
  readonly status?: StatusFilter;
  readonly reason?: ReasonFilter;
  readonly approvalReason?: ApprovalReasonFilter;
  readonly requestedBy?: RequestedByFilter;
  readonly requested?: DatePreset;
}

export const filterCount = (filters: Filters): number => Object.keys(filters).length;

const pick = <T extends string>(list: readonly T[], value: string | undefined): T | undefined =>
  list.find((entry) => entry === value);

/** The filters a panel answer holds: only a known value of a known field. */
export function filtersOf(values: Readonly<Record<string, string | undefined>>): Filters {
  const status = pick(STATUSES, values['status']);
  const reason = pick(REASONS, values['reason']);
  const approvalReason = pick(APPROVAL_REASONS, values['approvalReason']);
  const requestedBy = pick(REQUESTED_BY, values['requestedBy']);
  const requested = values['requested'];
  return {
    ...(status === undefined ? {} : { status }),
    ...(reason === undefined ? {} : { reason }),
    ...(approvalReason === undefined ? {} : { approvalReason }),
    ...(requestedBy === undefined ? {} : { requestedBy }),
    ...(isDatePreset(requested) ? { requested } : {}),
  };
}

/** The filters without a status that `view` does not hold; the same object when nothing goes. */
export function filtersInView(filters: Filters, view: View): Filters {
  const { status, ...rest } = filters;
  return status === undefined || VIEW_STATUSES[view].includes(status) ? filters : rest;
}

export interface Query {
  readonly view: View;
  /** The search box as typed: a customer (name or email), or a request or customer account id. */
  readonly q: string;
  readonly filters: Filters;
  readonly sort: Sort;
  readonly direction: Direction;
  /** Page numbers: the page from 1. */
  readonly page: number;
  readonly pageSize: number;
  /** Previous and next: the cursors that opened each page after the first. */
  readonly cursors: readonly string[];
}

export const DEFAULT_QUERY: Query = {
  view: 'pending',
  q: '',
  filters: {},
  sort: 'requested',
  direction: 'desc',
  page: 1,
  pageSize: PAGE_SIZES[0],
  cursors: [],
};
