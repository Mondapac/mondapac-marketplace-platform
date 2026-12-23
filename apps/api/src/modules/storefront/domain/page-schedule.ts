import { Temporal } from '@mondapac/shared-kernel';
import type { Problems } from './fields';

// Scheduled publish with automatic return (page editor design v5, section 8; john's Q3, 22 Dec
// 2026; build PR 4.1). An admin freezes a page's draft for a set time in the Market's zone, and may
// name a later time when the version buyers saw before goes back up as a new version. One schedule
// per page at a time; legal pages are never scheduled (their second admin and step-up code stay at
// the moment of publish). The worker publishes late if it was down, alerts after 15 minutes, never
// publishes once the return time has passed, and does not return a page someone published in
// between. Version states are not touched: the frozen content lives on the schedule row.

/** waiting to publish → live (published, return pending) → done; or cancelled; or failed. */
export const SCHEDULE_STATES = ['scheduled', 'live', 'done', 'cancelled', 'failed'] as const;
export type ScheduleState = (typeof SCHEDULE_STATES)[number];

/** The states that hold the page's one schedule. */
export const ACTIVE_SCHEDULE_STATES: readonly ScheduleState[] = ['scheduled', 'live'];

/**
 * How a schedule ended. `published`: went live and has no return time. `reverted`: went back.
 * `revert-skipped`: someone published the page in between, so it was left as it is.
 * `return-time-passed`: the worker came back after the return time and published nothing.
 * `refused`: the publish (or the return) failed its checks; `code` says why.
 */
export const SCHEDULE_OUTCOMES = [
  'published',
  'reverted',
  'revert-skipped',
  'return-time-passed',
  'refused',
] as const;
export type ScheduleOutcome = (typeof SCHEDULE_OUTCOMES)[number];

/** What the admins are told (an in-app notice to those who may publish pages). */
export const SCHEDULE_ALERTS = [
  /** Published, but more than {@link LATE_ALERT_AFTER} after its time. */
  'late',
  /** The scheduled publish was refused; nothing changed. */
  'publish-failed',
  /** The worker came back after the return time: nothing was published. */
  'return-time-passed',
  /** The return was not done: the page was published by someone in between. */
  'revert-skipped',
  /** The return was refused; the scheduled version stays up. */
  'revert-failed',
] as const;
export type ScheduleAlert = (typeof SCHEDULE_ALERTS)[number];

/** A publish later than this after its time is still done, with an alert (design v5, section 8). */
export const LATE_ALERT_AFTER = Temporal.Duration.from({ minutes: 15 });
/** The earliest a schedule may be set: a little ahead, so the dialog's time is never already past. */
export const MIN_LEAD = Temporal.Duration.from({ minutes: 5 });
/** The return comes at least this long after the publish. */
export const MIN_LIVE = Temporal.Duration.from({ minutes: 15 });
/** How far ahead a publish or a return may be set. */
export const MAX_AHEAD_DAYS = 400;

/** A ticked showcase: published with the page at its time, if its draft is still the one reviewed. */
export interface ScheduledShowcase {
  readonly id: string;
  readonly versionId: string;
  readonly updatedAt: Temporal.Instant;
}

/**
 * A wall-clock time in the Market's zone, as the admin typed it: `YYYY-MM-DDTHH:mm`. A time that
 * does not exist there (the hour skipped when clocks go forward) is refused; of a time that exists
 * twice (the hour repeated when clocks go back) the first is used (design v5, section 8).
 */
const LOCAL_TIME = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/u;

export function localInstant(
  value: unknown,
  zone: string,
):
  | { readonly ok: true; readonly instant: Temporal.Instant }
  | { readonly ok: false; readonly code: string } {
  if (typeof value !== 'string' || !LOCAL_TIME.test(value)) return { ok: false, code: 'format' };
  let plain: Temporal.PlainDateTime;
  try {
    plain = Temporal.PlainDateTime.from(value, { overflow: 'reject' });
  } catch {
    return { ok: false, code: 'format' };
  }
  const zoned = plain.toZonedDateTime(zone, { disambiguation: 'earlier' });
  // In a gap the zone moves the time; the admin's time does not exist there.
  if (!zoned.toPlainDateTime().equals(plain)) return { ok: false, code: 'not-a-local-time' };
  return { ok: true, instant: zoned.toInstant() };
}

/** The instant shown back to the admin in the Market's zone, as the dialog takes it. */
export function localTimeOf(instant: Temporal.Instant, zone: string): string {
  return instant.toZonedDateTimeISO(zone).toPlainDateTime().toString({ smallestUnit: 'minute' });
}

/**
 * Checks the two times against now: the publish at least {@link MIN_LEAD} ahead, the return (when
 * given) at least {@link MIN_LIVE} after the publish, both within {@link MAX_AHEAD_DAYS}.
 */
export function timeProblems(
  now: Temporal.Instant,
  publishAt: Temporal.Instant,
  revertAt: Temporal.Instant | null,
): Problems {
  const problems: Problems = [];
  const latest = now.add({ hours: MAX_AHEAD_DAYS * 24 });
  if (Temporal.Instant.compare(publishAt, now.add(MIN_LEAD)) < 0) {
    problems.push({ path: 'publishAt', code: 'too-soon' });
  } else if (Temporal.Instant.compare(publishAt, latest) > 0) {
    problems.push({ path: 'publishAt', code: 'too-far' });
  }
  if (revertAt !== null) {
    if (Temporal.Instant.compare(revertAt, publishAt.add(MIN_LIVE)) < 0) {
      problems.push({ path: 'revertAt', code: 'before-publish' });
    } else if (Temporal.Instant.compare(revertAt, latest) > 0) {
      problems.push({ path: 'revertAt', code: 'too-far' });
    }
  }
  return problems;
}

/** Whether `now` is past the alert threshold of a run due at `due`. */
export const isLate = (due: Temporal.Instant, now: Temporal.Instant): boolean =>
  Temporal.Instant.compare(now, due.add(LATE_ALERT_AFTER)) > 0;
