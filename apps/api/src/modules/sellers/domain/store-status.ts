import type { Id, Result } from '@mondapac/shared-kernel';
import { err, ok, Temporal } from '@mondapac/shared-kernel';
import {
  longestChosenClosing,
  openMinutesAlwaysReachable,
  parseLocalDate,
  type HoursProblem,
  type StoreHoursLimits,
} from './store-hours';
import {
  firstOpeningOnLaterDate,
  type ClosedDays,
  type ShortStatus,
  type StoreSchedule,
} from './store-schedule';

// What a store may set as its status (ADR-0064 decisions 2, 3 and 7). Pure: the instant is an
// argument, no clock, no I/O.

/** Why a store paused: for Mondapac and the store's team, never shown to buyers. */
export const PAUSE_REASONS = [
  'too-many-orders',
  'short-staffed',
  'out-of-stock',
  'equipment',
  'other',
] as const;
export type PauseReason = (typeof PAUSE_REASONS)[number];

export const STORE_STATUS_KINDS = ['busy', 'paused', 'closed'] as const;
export type StoreStatusKind = (typeof STORE_STATUS_KINDS)[number];

/** A busy time or a pause as the store set it. */
export type StoredShortStatus = ShortStatus & {
  readonly id: Id<'StoreStatusPeriod'>;
  readonly reason: PauseReason | null;
};
export type StoredClosedDays = ClosedDays & { readonly id: Id<'StoreStatusPeriod'> };

/**
 * The latest a busy time or a pause made at `now` may last: the first opening on a later local
 * date, and never longer than the Market's limit.
 */
export function latestShortEnd(
  schedule: StoreSchedule,
  now: Temporal.Instant,
  limits: Pick<StoreHoursLimits, 'pauseMaxMinutes'>,
): Temporal.Instant {
  const most = now.add({ minutes: limits.pauseMaxMinutes });
  const opening = firstOpeningOnLaterDate(schedule, now);
  return opening !== null && Temporal.Instant.compare(opening, most) < 0 ? opening : most;
}

/** When it ends: after `minutes`, or for null at the latest instant it may last. */
export function shortEndOf(
  minutes: unknown,
  schedule: StoreSchedule,
  now: Temporal.Instant,
  limits: Pick<StoreHoursLimits, 'pauseMaxMinutes'>,
): Result<Temporal.Instant, readonly HoursProblem[]> {
  const latest = latestShortEnd(schedule, now, limits);
  if (minutes === null) return ok(latest);
  if (typeof minutes !== 'number' || !Number.isInteger(minutes) || minutes < 1) {
    return err([{ path: 'minutes', code: 'range' }]);
  }
  if (minutes > limits.pauseMaxMinutes) return err([{ path: 'minutes', code: 'too-long' }]);
  const until = now.add({ minutes });
  return Temporal.Instant.compare(until, latest) > 0
    ? err([{ path: 'minutes', code: 'past-next-opening' }])
    : ok(until);
}

/** The two dates of a closing as sent, each an ISO calendar date. */
export function parseClosingDates(raw: {
  readonly firstDate?: unknown;
  readonly lastDate?: unknown;
}): Result<
  { readonly firstDate: Temporal.PlainDate; readonly lastDate: Temporal.PlainDate },
  readonly HoursProblem[]
> {
  const firstDate = parseLocalDate(raw.firstDate);
  const lastDate = parseLocalDate(raw.lastDate);
  if (firstDate !== null && lastDate !== null) return ok({ firstDate, lastDate });
  return err([
    ...(firstDate === null ? [{ path: 'firstDate', code: 'format' }] : []),
    ...(lastDate === null ? [{ path: 'lastDate', code: 'format' }] : []),
  ]);
}

/** Whether a closing covers `date`. */
export const closesOn = (closed: ClosedDays | null, date: Temporal.PlainDate): boolean =>
  closed !== null &&
  Temporal.PlainDate.compare(closed.firstDate, date) <= 0 &&
  Temporal.PlainDate.compare(date, closed.lastDate) <= 0;

/**
 * The closing the store asks for, made at `now` on its local date `today`. A store closed today
 * can only change the end of that closing: it keeps its first date and its start, so the limit
 * counts from there. One that begins today begins at `now`.
 */
export function plannedClosing(
  wanted: { readonly firstDate: Temporal.PlainDate; readonly lastDate: Temporal.PlainDate },
  current: ClosedDays | null,
  today: Temporal.PlainDate,
  now: Temporal.Instant,
): Result<Omit<ClosedDays, 'message'>, readonly HoursProblem[]> {
  const { firstDate, lastDate } = wanted;
  if (Temporal.PlainDate.compare(lastDate, firstDate) < 0) {
    return err([{ path: 'lastDate', code: 'before-first' }]);
  }
  if (Temporal.PlainDate.compare(lastDate, today) < 0) {
    return err([{ path: 'lastDate', code: 'past' }]);
  }
  if (current !== null && closesOn(current, today)) {
    // To open again and close later, the store ends this closing first.
    if (!firstDate.equals(current.firstDate) && !firstDate.equals(today)) {
      return err([{ path: 'firstDate', code: 'closed-now' }]);
    }
    return ok({ firstDate: current.firstDate, lastDate, startsAt: current.startsAt });
  }
  if (Temporal.PlainDate.compare(firstDate, today) < 0) {
    return err([{ path: 'firstDate', code: 'past' }]);
  }
  return ok({ firstDate, lastDate, startsAt: firstDate.equals(today) ? now : null });
}

/** Why the store may not close as `schedule.closedDays` says; none when it may. */
export function closingProblems(
  schedule: StoreSchedule,
  today: Temporal.PlainDate,
  limits: Pick<StoreHoursLimits, 'closedDaysMax' | 'daysAheadMax'>,
  acceptanceMinutes: number,
): readonly HoursProblem[] {
  const closed = schedule.closedDays;
  if (closed === null) return [];
  const latest = today.add({ days: limits.daysAheadMax });
  if (Temporal.PlainDate.compare(closed.lastDate, latest) > 0) {
    return [{ path: 'lastDate', code: 'too-far' }];
  }
  if (longestChosenClosing(schedule) > limits.closedDaysMax) {
    return [{ path: 'lastDate', code: 'closed-too-long' }];
  }
  return openMinutesAlwaysReachable(schedule, today, acceptanceMinutes)
    ? []
    : [{ path: 'lastDate', code: 'too-little-open-time' }];
}
