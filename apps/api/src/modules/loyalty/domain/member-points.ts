import type { Temporal } from '@mondapac/shared-kernel';

// The vocabulary of the members list of the points program (marketing PR 6.6): one row for every buyer
// who ever got points. Names live in identity, so the list neither sorts by them nor keeps them.

/** `short`: below zero, after a refund of points that were used. `closed`: the buyer was erased. */
export const POINTS_MEMBER_VIEWS = ['all', 'usable', 'waiting', 'short', 'closed'] as const;
export type PointsMemberView = (typeof POINTS_MEMBER_VIEWS)[number];

export const POINTS_MEMBER_SORTS = ['available', 'pending', 'joined'] as const;
export interface PointsMemberSort {
  readonly key: (typeof POINTS_MEMBER_SORTS)[number];
  readonly direction: 'asc' | 'desc';
}

/** The columns a user may show, hide and reorder, and the optional columns of the export. */
export const POINTS_MEMBER_COLUMNS = ['pending', 'last-change', 'joined'] as const;
export const POINTS_MEMBER_EXPORT_COLUMNS = [
  ...POINTS_MEMBER_COLUMNS,
  'email',
  'closed',
  'member-id',
] as const;
export type PointsMemberExportColumn = (typeof POINTS_MEMBER_EXPORT_COLUMNS)[number];

/** Every part narrows; null: no condition. Points are inclusive at both ends. */
export interface PointsMemberFilter {
  readonly view: PointsMemberView;
  readonly minPoints: bigint | null;
  readonly maxPoints: bigint | null;
  readonly minPending: bigint | null;
  /** The points account was opened at or after `joinedFrom` and before `joinedTo`. */
  readonly joinedFrom: Temporal.Instant | null;
  readonly joinedTo: Temporal.Instant | null;
  /** The members a search found; null: no search. */
  readonly accountIds: readonly string[] | null;
}
