// Answers of the routes of a module's dated limits (apps/api platform/dated-limits). Every module that
// has such limits answers in this shape, so one component draws them. Amounts are digit strings: minor
// units of the Market currency, days, months, points or basis points, by `unit`.

export type LimitUnit = 'money' | 'days' | 'months' | 'points' | 'bps' | 'count';

export interface LimitPending {
  readonly id: string;
  readonly amount: string;
  readonly reason: string;
  readonly requestedAt: string;
  /** Null: no name to show (a former team member). */
  readonly requestedBy: string | null;
  readonly approvedBy: string | null;
  /** Null: it waits for a second admin. */
  readonly startsAt: string | null;
  /** False in the last minute before the start. */
  readonly cancellable: boolean;
  /** What stops this admin from approving it; null: nothing. */
  readonly blockedBy: string | null;
}

export interface Limit {
  readonly setting: string;
  readonly unit: LimitUnit;
  readonly amount: string;
  readonly min: string;
  readonly max: string;
  /** The direction of a change that waits. */
  readonly waits: 'raise' | 'lower' | 'any' | 'none';
  /** A change that waits also needs a second admin. */
  readonly secondAdmin: boolean;
  /** Null: the starting value of the Market. */
  readonly since: string | null;
  readonly followsId: string | null;
  readonly pending: LimitPending | null;
}

export interface Limits {
  readonly currency: string;
  readonly limits: readonly Limit[];
}

export interface LimitChange {
  readonly id: string;
  readonly setting: string;
  /** Null: not known any more. */
  readonly before: string | null;
  readonly amount: string;
  readonly reason: string;
  readonly requestedAt: string;
  readonly requestedBy: string | null;
  readonly needsApproval: boolean;
  readonly approvedAt: string | null;
  readonly approvedBy: string | null;
  readonly startsAt: string | null;
  readonly cancelledAt: string | null;
  readonly cancelledBy: string | null;
  readonly cancelReason: string | null;
}

export interface LimitHistory {
  readonly changes: readonly LimitChange[];
}

/** The keys of the two-step codes of a module's limits; each code is for one change. */
export interface LimitActions {
  readonly change: string;
  /** Absent: no limit of the module needs a second admin. */
  readonly approve?: string;
  readonly cancel: string;
}

/** The words of one limit, from the module's own texts. */
export interface LimitWords {
  readonly name: string;
  readonly help: string;
}

/** The wait of a change in the risky direction (`LIMIT_WAIT_HOURS` in the API). */
export const LIMIT_WAIT_HOURS = 72;
export const LIMIT_REASON_MIN = 10;
export const LIMIT_REASON_MAX = 500;
