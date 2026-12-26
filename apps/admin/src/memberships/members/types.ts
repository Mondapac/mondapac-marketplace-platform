// Answers and queries of the Members list (apps/api memberships members.controller.ts, build
// PR 1.2). Reading needs the protected `memberships.member.view`; giving a plan and undoing a bulk
// change need `.grant`, the file needs `.export`, each with a fresh two-step code. Plain module.

import { DAY, startOfDay } from '../../sales/day-start.ts';
import type { SavedFilter } from '../../sales/sales-saved.ts';
import type { Audience, ProgramStatus } from '../builder/types.ts';

export const MEMBER_VIEW_PERMISSION = 'memberships.member.view';
export const MEMBER_GRANT_PERMISSION = 'memberships.member.grant';
export const MEMBER_EXPORT_PERMISSION = 'memberships.member.export';

export const MEMBERS_API_PATH = 'memberships/admin/members';
export const MEMBERS_EXPORT_API_PATH = `${MEMBERS_API_PATH}/export`;
export const MOVES_API_PATH = `${MEMBERS_API_PATH}/bulk-moves`;
export const MOVE_API_PATH = `${MEMBERS_API_PATH}/bulk-move`;
export const MOVE_PREVIEW_API_PATH = `${MEMBERS_API_PATH}/bulk-move/preview`;
export const undoMoveApiPath = (moveId: string) => `${MOVES_API_PATH}/${moveId}/undo`;
export const memberApiPath = (memberId: string) => `${MEMBERS_API_PATH}/${memberId}`;
export const grantApiPath = (memberId: string) => `${memberApiPath(memberId)}/grant`;
export const pauseApiPath = (memberId: string) => `${memberApiPath(memberId)}/pause`;

export const LIST_KEY = 'admin.memberships.members';

/** The API's bounds: a grant's length, a reason, one bulk change and the ticked rows of a file. */
export const GRANT_MAX_DAYS = 366;
export const REASON_MAX = 500;
export const MOVE_MAX_MEMBERS = 100;
export const EXPORT_MAX_ROWS = 200;
export const PAGE_SIZES = [25, 50, 100] as const;
/** The deepest row page numbers reach, the same on every list; deeper rows need a filter. */
export { MAX_PAGED_ROWS } from '@mondapac/ui';
export const SEARCH_MIN = 2;
export const SEARCH_MAX = 80;

export const VIEWS = ['all', 'buyers', 'sellers', 'given', 'ending-soon', 'paused'] as const;
export type View = (typeof VIEWS)[number];
export const SOURCES = ['orders', 'pass', 'points', 'admin', 'invite', 'default', 'none'] as const;
export type Source = (typeof SOURCES)[number];
export const SORTS = ['since', 'until', 'spend', 'orders'] as const;
export type Sort = (typeof SORTS)[number];
export type Direction = 'asc' | 'desc';
export const OPTIONAL_COLUMNS = ['source', 'spend', 'orders', 'until', 'since', 'program'] as const;
export type OptionalColumn = (typeof OPTIONAL_COLUMNS)[number];
export const DEFAULT_COLUMNS: readonly OptionalColumn[] = ['source', 'spend', 'orders', 'until'];

export interface PlanName {
  readonly id: string;
  readonly key: string;
  readonly name: string;
}
export interface MemberRow {
  /** `<programId>:<memberId>`. */
  readonly rowId: string;
  /** The customer account or the seller. */
  readonly memberId: string;
  readonly audience: Audience;
  readonly name: string | null;
  readonly email: string | null;
  readonly program: { readonly id: string; readonly name: string };
  readonly plan: PlanName | null;
  readonly source: Exclude<Source, 'none'> | null;
  readonly since: string | null;
  /** The instant the plan ends: the first one after its last day. */
  readonly until: string | null;
  readonly pause: { readonly at: string; readonly reason: string } | null;
  readonly activity: {
    readonly days: number;
    readonly spendMinor: string;
    readonly currency: string;
    readonly orders: number;
  } | null;
  readonly actions: readonly string[];
}
export interface PlanOption {
  readonly id: string;
  readonly name: string;
  readonly rank: number;
  readonly grantable: boolean;
  readonly members: readonly { readonly source: string; readonly count: number }[];
}
export interface ProgramOption {
  readonly id: string;
  readonly name: string;
  readonly audience: Audience;
  readonly status: ProgramStatus;
  readonly timeZone: string;
  readonly plans: readonly PlanOption[];
}
export type Counts = Readonly<Record<View, number>>;
export interface MembersPage {
  readonly items: readonly MemberRow[];
  readonly page: number;
  readonly pageSize: number;
  /** null with Previous and next. */
  readonly total: number | null;
  readonly hasNext: boolean;
  readonly counts: Counts;
  readonly programs: readonly ProgramOption[];
  readonly searchCapped: boolean;
  readonly buyerNamesHidden: boolean;
  readonly currency: string;
}

export interface Member {
  readonly memberId: string;
  readonly audience: Audience;
  readonly name: string | null;
  readonly rows: readonly MemberRow[];
  readonly programs: readonly ProgramOption[];
  readonly sources: readonly {
    readonly programId: string;
    readonly plan: PlanName | null;
    readonly kind: string;
    readonly startsAt: string;
    readonly endsAt: string | null;
    readonly reason: string | null;
  }[];
  readonly changes: readonly {
    readonly from: PlanName | null;
    readonly to: PlanName | null;
    readonly at: string;
    readonly byAdmin: boolean;
  }[];
  readonly mayGrant: boolean;
}

export interface GrantOutcome {
  readonly moveId: string | null;
  readonly moved: number;
  readonly skipped: number;
  /** Over the daily limit: nothing was given, a second admin decides. */
  readonly request: { readonly id: string; readonly number: number } | null;
}
export interface MovePreview {
  readonly plan: PlanName;
  readonly endsAt: string;
  readonly members: number;
  readonly up: number;
  readonly down: number;
  readonly newEnd: number;
  readonly skipped: { readonly paused: number; readonly hasAsMuch: number };
  readonly from: readonly { readonly plan: PlanName | null; readonly members: number }[];
  readonly limit: { readonly perDay: number; readonly used: number };
  readonly needsReview: boolean;
}
export interface MemberMove {
  readonly id: string;
  readonly program: { readonly id: string; readonly name: string } | null;
  readonly plan: PlanName | null;
  readonly endsAt: string;
  readonly reason: string;
  readonly members: number;
  readonly movedAt: string;
  readonly reviewed: boolean;
  readonly undoneAt: string | null;
}

export const FILTER_KEYS = [
  'programId',
  'planId',
  'source',
  'untilFrom',
  'untilTo',
  'minSpend',
  'maxSpend',
  'minOrders',
] as const;
export type FilterKey = (typeof FILTER_KEYS)[number];
/** As the API takes them: instants for the end, minor units for the spend. */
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
  sort: 'since',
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
  `${MEMBERS_API_PATH}?${new URLSearchParams({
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
export type SavedMembers = SavedFilter<SavedPayload>;
export function payloadOf(query: Query): SavedPayload {
  const filters = known(query.filters);
  return {
    v: 1,
    view: query.view,
    ...(Object.keys(filters).length === 0 ? {} : { filters }),
    ...(query.sort === DEFAULT_QUERY.sort ? {} : { sort: query.sort }),
    ...(query.direction === DEFAULT_QUERY.direction ? {} : { direction: query.direction }),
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

// --- days ------------------------------------------------------------------------------------
// A plan ends at the first instant after its last day, so "until 24 Mar" is an end at 25 Mar 00:00:
// the last day is the day of the instant just before the end.

export const lastInstantOf = (endsAt: string): string =>
  new Date(Date.parse(endsAt) - 1).toISOString();

/** The day (yyyy-mm-dd) of an instant on the clock of a zone. */
export function dayIn(instant: string | number, zone: string): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      numberingSystem: 'latn',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    })
      .formatToParts(new Date(instant))
      .map((part) => [part.type, part.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}`;
}

export function addDays(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

const after = (instant: string | null): string | null =>
  instant === null ? null : new Date(Date.parse(instant) + 1).toISOString();
/** The end filters for plans whose last day is `from` or later, and `to` or earlier. */
export const untilFromOf = (day: string, zone: string): string | null =>
  after(startOfDay(day, zone));
export const untilToOf = (day: string, zone: string): string | null =>
  after(startOfDay(day, zone, 1));
/** The days behind those filters, for the fields and the chips. */
export const fromDayOf = (instant: string, zone: string): string => dayIn(instant, zone);
export const toDayOf = (instant: string, zone: string): string =>
  dayIn(Date.parse(instant) - 2, zone);

/** A day a plan may be given until: today to 366 days ahead, on the program's clock. */
export function isGrantDay(day: string, zone: string, now: number): boolean {
  const today = dayIn(now, zone);
  return DAY.test(day) && day >= today && day <= addDays(today, GRANT_MAX_DAYS);
}

// --- names -----------------------------------------------------------------------------------

export interface GrantChoice {
  readonly planId: string;
  readonly plan: string;
  readonly program: ProgramOption;
}
/** The plans an admin may give, the lowest first. */
export const grantChoices = (programs: readonly ProgramOption[]): readonly GrantChoice[] =>
  programs.flatMap((program) =>
    [...program.plans]
      .sort((a, b) => a.rank - b.rank)
      .filter((plan) => plan.grantable)
      .map((plan) => ({ planId: plan.id, plan: plan.name, program })),
  );
export const zoneOfRow = (
  row: Pick<MemberRow, 'program'>,
  programs: readonly ProgramOption[],
  otherwise: string,
): string => programs.find(({ id }) => id === row.program.id)?.timeZone ?? otherwise;
