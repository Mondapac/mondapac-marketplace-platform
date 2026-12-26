import type { Id, Temporal } from '@mondapac/shared-kernel';
import type { ProgramAudience } from './programs';

// The vocabulary of the Members list (membership plan v5.2 section 14, example 8; build PR 1.2).
// Names live in customers and sellers, so the list neither sorts by them nor keeps them: a search
// is turned into member ids first.

/** The tabs. `given`: a plan an admin gave; `ending-soon`: a plan that ends in 30 days. */
export const MEMBER_LIST_VIEWS = [
  'all',
  'buyers',
  'sellers',
  'given',
  'ending-soon',
  'paused',
] as const;
export type MemberListView = (typeof MEMBER_LIST_VIEWS)[number];
export const ENDING_SOON_DAYS = 30;

/** What gives a member its plan; `none`: it is on no plan. */
export const MEMBER_LIST_SOURCES = [
  'orders',
  'pass',
  'points',
  'admin',
  'invite',
  'default',
  'none',
] as const;
export type MemberListSource = (typeof MEMBER_LIST_SOURCES)[number];

export const MEMBER_SORT_KEYS = ['since', 'until', 'spend', 'orders'] as const;
export type MemberSortKey = (typeof MEMBER_SORT_KEYS)[number];
export interface MemberSort {
  readonly key: MemberSortKey;
  readonly direction: 'asc' | 'desc';
}

/** The columns a user may show, hide and reorder, and the optional columns of the export. */
export const MEMBER_LIST_COLUMNS = [
  'program',
  'source',
  'spend',
  'orders',
  'since',
  'until',
] as const;
export const MEMBER_EXPORT_COLUMNS = [
  ...MEMBER_LIST_COLUMNS,
  'email',
  'paused',
  'member-id',
] as const;
export type MemberExportColumn = (typeof MEMBER_EXPORT_COLUMNS)[number];

export const MEMBER_ROW_ACTIONS = ['view', 'grant', 'pause', 'resume', 'change-plan'] as const;
export type MemberRowAction = (typeof MEMBER_ROW_ACTIONS)[number];

/** Every part narrows; null: no condition. */
export interface MemberListFilter {
  readonly audience: ProgramAudience | null;
  readonly programId: Id<'MembershipProgram'> | null;
  readonly planId: Id<'MembershipPlan'> | null;
  readonly source: MemberListSource | null;
  readonly paused: boolean | null;
  /** The plan ends at or after `untilFrom` and before `untilTo`. */
  readonly untilFrom: Temporal.Instant | null;
  readonly untilTo: Temporal.Instant | null;
  readonly minSpend: bigint | null;
  readonly maxSpend: bigint | null;
  readonly minOrders: number | null;
  /** The members a search found; null: no search. */
  readonly memberIds: readonly string[] | null;
}

/** How many members a day an admin may give a plan alone; more needs a second person. */
export const GRANTS_PER_DAY = 20;
/** The longest grant, from today in the program's zone. */
export const GRANT_MAX_DAYS = 366;
/** The most members of one bulk move: what one System request can name (its lists hold 100). */
export const MOVE_MAX_MEMBERS = 100;
