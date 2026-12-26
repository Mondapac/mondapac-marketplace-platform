// What the platform owes buyers in points, and the level that warns (loyalty, marketing plan PR 6.6).
// Points and money are digit strings. Plain module.

export const POINTS_REPORT_HREF = '/points-program/report';
export const LIABILITY_PATH = 'loyalty/admin/liability';
/** The highest warning level the API takes. */
export const MAX_ALERT_MINOR = '100000000000';
export const LIABILITY_ALERT_PATH = `${LIABILITY_PATH}/alert`;

export const MOVES = [
  'given',
  'used',
  'takenBack',
  'ended',
  'correctedUp',
  'correctedDown',
] as const;
export type Move = (typeof MOVES)[number];
export interface LiabilityAlert {
  readonly version: number;
  /** Null: no warning. */
  readonly levelMinor: string | null;
}
export interface PointsLiability {
  readonly open: boolean;
  readonly currency: string;
  /** Usable points and those of rewards being made. */
  readonly owed: string;
  /** Null: no reward gives money, so points have no price. */
  readonly owedMinor: string | null;
  readonly usable: string;
  readonly held: string;
  /** Not owed yet: the order can still be sent back. */
  readonly pending: string;
  readonly pendingMinor: string | null;
  /** What buyers are below zero, all together: zero or less. */
  readonly short: string;
  readonly alert: LiabilityAlert;
  /** The level is reached; null: it cannot be said. */
  readonly passed: boolean | null;
  /** This month so far, then the last one; `month` is its first day. */
  readonly months: readonly ({ readonly month: string } & Readonly<Record<Move, string>>)[];
  readonly at: string;
}
