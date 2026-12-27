// The members of the points program, one member with its ledger, and a correction (loyalty, marketing
// plan PR 6.6). Points are digit strings. Reading needs the protected `loyalty.member.view`;
// correcting needs `loyalty.points.correct` and the file `loyalty.member.export`, each with a fresh
// two-step code. Plain module.

import { startOfDay } from '../../sales/day-start.ts';
import type { SavedFilter } from '../../sales/sales-saved.ts';
import { dayIn } from '../../memberships/members/types.ts';

export const POINTS_MEMBER_VIEW = 'loyalty.member.view';
export const POINTS_MEMBER_EXPORT = 'loyalty.member.export';
export const POINTS_CORRECT = 'loyalty.points.correct';

export const POINTS_MEMBERS_HREF = '/points-program/members';
export const pointsMemberHref = (accountId: string) =>
  `${POINTS_MEMBERS_HREF}/${encodeURIComponent(accountId)}`;
export const POINTS_MEMBERS_PATH = 'loyalty/admin/members';
export const POINTS_MEMBERS_EXPORT_PATH = `${POINTS_MEMBERS_PATH}/export`;
export const pointsMemberPath = (accountId: string, before: string | null = null) =>
  `${POINTS_MEMBERS_PATH}/${encodeURIComponent(accountId)}${before === null ? '' : `?before=${before}`}`;
export const correctionsPath = (accountId: string) =>
  `${POINTS_MEMBERS_PATH}/${encodeURIComponent(accountId)}/corrections`;

export const LIST_KEY = 'admin.loyalty.members';

/** The API's bounds. */
export const EXPORT_MAX_ROWS = 200;
export const NOTE_MAX = 500;
export const PAGE_SIZES = [25, 50, 100] as const;
/** The deepest row page numbers reach, the same on every list; deeper rows need a filter. */
export { MAX_PAGED_ROWS } from '@mondapac/ui';
export const SEARCH_MIN = 2;
export const SEARCH_MAX = 80;

export const VIEWS = ['all', 'usable', 'waiting', 'short', 'closed'] as const;
export type View = (typeof VIEWS)[number];
export const SORTS = ['available', 'pending', 'joined'] as const;
export type Sort = (typeof SORTS)[number];
export type Direction = 'asc' | 'desc';
export const OPTIONAL_COLUMNS = ['pending', 'last-change', 'joined'] as const;
export type OptionalColumn = (typeof OPTIONAL_COLUMNS)[number];
export const DEFAULT_COLUMNS: readonly OptionalColumn[] = OPTIONAL_COLUMNS;

/** Whether the names could be read: hidden without the customers' own key. */
export type Names = 'shown' | 'hidden' | 'unavailable';
export type EntryKind = 'PENDING' | 'FINAL' | 'REVERSAL' | 'SPEND' | 'EXPIRY' | 'CORRECTION';

export interface PointsMember {
  readonly accountId: string;
  readonly name: string | null;
  readonly email: string | null;
  /** Below zero after a refund of points that were used. */
  readonly available: string;
  readonly pending: string;
  readonly joinedAt: string | null;
  /** The customer deleted the account. */
  readonly closedAt: string | null;
  readonly lastChange: { readonly kind: EntryKind; readonly at: string } | null;
  readonly actions: readonly string[];
}
export type Counts = Readonly<Record<View, number>>;
export interface PointsMembersPage {
  readonly items: readonly PointsMember[];
  readonly page: number;
  readonly pageSize: number;
  /** null with Previous and next. */
  readonly total: number | null;
  readonly hasNext: boolean;
  readonly counts: Counts;
  readonly open: boolean;
  readonly searchCapped: boolean;
  readonly names: Names;
}

export const CORRECTION_REASONS = [
  'MISSING_POINTS',
  'WRONG_POINTS',
  'SERVICE_PROBLEM',
  'MISUSE',
  'OTHER',
] as const;
export type CorrectionReason = (typeof CORRECTION_REASONS)[number];

export interface PointsEntry {
  readonly seq: string;
  readonly kind: EntryKind;
  readonly at: string;
  readonly availableDelta: string;
  readonly pendingDelta: string;
  readonly availableAfter: string;
  readonly pendingAfter: string;
  readonly orderId: string | null;
  readonly activity: string | null;
  /** Points of an invite: the buyer invited (`referrer`) or was the `friend`. An older API: absent. */
  readonly invite?: string | null;
  /** Extra points a store gives and pays for. An older API: absent. */
  readonly shop?: boolean;
  readonly reward: string | null;
  readonly correction: {
    readonly id: string;
    readonly points: number;
    readonly reason: CorrectionReason;
    readonly note: string | null;
    readonly byName: string | null;
    readonly systemRequestId: string | null;
  } | null;
}
export interface UsedOfLimit {
  readonly limit: number;
  readonly used: number;
}
export interface CorrectionLimits {
  readonly maxPoints: number;
  /** This buyer this month, by all admins. */
  readonly buyerMonth: UsedOfLimit;
  /** This admin this month, for all buyers. */
  readonly staffMonth: UsedOfLimit;
}
export interface PointsMemberView {
  readonly member: PointsMember;
  /** Null: no reward gives money, so points have no price. */
  readonly worthMinor: string | null;
  readonly currency: string;
  readonly open: boolean;
  readonly names: Names;
  readonly entries: readonly PointsEntry[];
  readonly next: string | null;
  /** Null: this admin may correct nothing here. */
  readonly limits: CorrectionLimits | null;
}
export interface CorrectionOutcome {
  /** False: it waits for a second admin. */
  readonly corrected: boolean;
  readonly available: string;
  readonly request: { readonly id: string; readonly number: number } | null;
}

/** A correction this large is not this admin's alone: a second admin decides. */
export const needsSecondAdmin = (points: number, limits: CorrectionLimits): boolean =>
  [limits.buyerMonth, limits.staffMonth].some(({ limit, used }) => used + Math.abs(points) > limit);

export const FILTER_KEYS = [
  'minPoints',
  'maxPoints',
  'minPending',
  'joinedFrom',
  'joinedTo',
] as const;
export type FilterKey = (typeof FILTER_KEYS)[number];
/** As the API takes them: whole points, and instants for the days. */
export type Filters = Readonly<Partial<Record<FilterKey, string>>>;

export interface Query {
  readonly view: View;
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
  sort: 'available',
  direction: 'desc',
  page: 1,
  pageSize: PAGE_SIZES[0],
};

const known = (filters: Readonly<Record<string, unknown>>): Filters =>
  Object.fromEntries(
    FILTER_KEYS.flatMap((key) => {
      const value = filters[key];
      return typeof value === 'string' && value !== '' ? [[key, value]] : [];
    }),
  );
/** The search the API can run: what is too short asks for nothing. */
export const searchOf = (text: string): string | null => {
  const trimmed = text.trim();
  return [...trimmed].length < SEARCH_MIN ? null : trimmed;
};

/** What picks the rows: the view, the search and the filters, then their order. */
export function selectorOf(query: Query): Record<string, string> {
  const q = searchOf(query.q);
  return {
    view: query.view,
    ...(q === null ? {} : { q }),
    ...known(query.filters),
    sort: query.sort,
    direction: query.direction,
  };
}
export const listApiPath = (query: Query, paging: 'pages' | 'prev-next'): string =>
  `${POINTS_MEMBERS_PATH}?${new URLSearchParams({
    ...selectorOf(query),
    page: String(query.page),
    pageSize: String(query.pageSize),
    paging,
  }).toString()}`;

/** The document a saved filter keeps. The search is not saved: it may hold a person's name. */
export interface SavedPayload {
  readonly v: 1;
  readonly view: View;
  readonly filters?: Filters;
  readonly sort?: Sort;
  readonly direction?: Direction;
}
export type SavedPointsMembers = SavedFilter<SavedPayload>;
export function payloadOf(query: Query): SavedPayload {
  const filters = known(query.filters);
  return {
    v: 1,
    view: query.view,
    ...(Object.keys(filters).length === 0 ? {} : { filters }),
    // The API requires both, also when they are the defaults.
    sort: query.sort,
    direction: query.direction,
  };
}
export const queryOf = (payload: SavedPayload, pageSize: number): Query => ({
  ...DEFAULT_QUERY,
  view: VIEWS.find((view) => view === payload.view) ?? DEFAULT_QUERY.view,
  filters: known(payload.filters ?? {}),
  sort: SORTS.find((sort) => sort === payload.sort) ?? DEFAULT_QUERY.sort,
  direction: payload.direction === 'asc' ? 'asc' : DEFAULT_QUERY.direction,
  pageSize,
});

export const cleanColumns = (ids: readonly string[] | undefined): readonly OptionalColumn[] =>
  ids === undefined
    ? DEFAULT_COLUMNS
    : [...new Set(ids)].filter((id): id is OptionalColumn =>
        (OPTIONAL_COLUMNS as readonly string[]).includes(id),
      );

/** "Joined to" ends at the first instant after its day. */
export const joinedFromOf = (day: string, zone: string): string | null => startOfDay(day, zone);
export const joinedToOf = (day: string, zone: string): string | null => startOfDay(day, zone, 1);
/** The days behind those filters, for the fields and the chips. */
export const fromDayOf = (instant: string, zone: string): string => dayIn(instant, zone);
export const toDayOf = (instant: string, zone: string): string =>
  dayIn(Date.parse(instant) - 1, zone);

/** The ticked rows, or every row the view, the search and the filters match, in the list's order. */
export const exportBody = (input: {
  readonly format: 'csv' | 'xlsx';
  readonly columns: readonly OptionalColumn[];
  readonly query: Query;
  readonly rowIds: readonly string[] | null;
}) => ({
  format: input.format,
  // What the file adds to the shown columns: how to reach the member, and who left.
  columns: [...input.columns, 'email', 'closed', 'member-id'].join(','),
  ...(input.rowIds === null ? selectorOf(input.query) : { rowIds: input.rowIds }),
});
