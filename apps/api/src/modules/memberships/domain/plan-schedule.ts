import { Temporal } from '@mondapac/shared-kernel';
import type { ValueIssue } from './entitlements';

// Scheduled publish with automatic return (membership plan v5.2 section 13; build PR 0.4). The admin
// types a wall-clock time in the zone of the program (ADR-0005); it is resolved once, when the
// schedule is made, and kept as an instant, so a clock change in between does not move it. One open
// schedule per plan.

/** waiting for its start; live and waiting for its return; closed. */
export const SCHEDULE_STATES = ['scheduled', 'live', 'closed'] as const;
export type ScheduleState = (typeof SCHEDULE_STATES)[number];

/** How a schedule closed. The first four changed nothing. */
export const SCHEDULE_OUTCOMES = [
  /** An admin, or a rejected review, took it back before its start. */
  'cancelled',
  /** The worker came back after the return time. */
  'return-time-passed',
  /** Another version went live first: what the admin compared with is no longer live. */
  'superseded',
  /** A check of the publish failed at the start: a conflict, a retired plan, or too short a notice. */
  'refused',
  /** Live, with no return time. */
  'published',
  'returned',
  /** Someone published the plan while its return was waiting; that version stays. */
  'return-skipped',
] as const;
export type ScheduleOutcome = (typeof SCHEDULE_OUTCOMES)[number];

/** The return comes at least this long after the start. */
export const MIN_LIVE_MINUTES = 60;
/** How far ahead a start or a return may be set: past the longest notice, a year. */
export const MAX_AHEAD_DAYS = 400;

const LOCAL_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

/**
 * `YYYY-MM-DDTHH:mm` in `zone` as an instant. A time that the clocks skip is refused
 * (`not-a-local-time`); of a time that comes twice the first is used.
 */
export function localInstant(raw: unknown, zone: string): Temporal.Instant | string {
  if (typeof raw !== 'string' || !LOCAL_TIME.test(raw)) return 'format';
  let local: Temporal.PlainDateTime;
  try {
    local = Temporal.PlainDateTime.from(raw, { overflow: 'reject' });
  } catch {
    return 'format';
  }
  const zoned = local.toZonedDateTime(zone, { disambiguation: 'earlier' });
  return zoned.toPlainDateTime().equals(local) ? zoned.toInstant() : 'not-a-local-time';
}

/**
 * The first moment a change that is worse for members may start: `noticeDays` calendar days in the
 * zone after they are told (the law and tax rule `plan-notice`).
 */
export const earliestAfterNotice = (
  told: Temporal.Instant,
  zone: string,
  noticeDays: number,
): Temporal.Instant => told.toZonedDateTimeISO(zone).add({ days: noticeDays }).toInstant();

export interface PublishTimes {
  /** Null: now. */
  readonly startsAt: Temporal.Instant | null;
  /** Null: no return. */
  readonly endsAt: Temporal.Instant | null;
}

/** Reads the two times of a publish; absent and null mean "now" and "no return". */
export function parsePublishTimes(
  raw: { readonly startsAt?: unknown; readonly endsAt?: unknown },
  zone: string,
  now: Temporal.Instant,
): PublishTimes | readonly ValueIssue[] {
  const issues: ValueIssue[] = [];
  const latest = now.add({ hours: MAX_AHEAD_DAYS * 24 });
  const read = (path: 'startsAt' | 'endsAt', notBefore: Temporal.Instant) => {
    const value = raw[path] ?? null;
    if (value === null) return null;
    const at = localInstant(value, zone);
    if (typeof at === 'string') {
      issues.push({ path, code: at });
      return null;
    }
    if (Temporal.Instant.compare(at, notBefore) < 0) issues.push({ path, code: 'too-soon' });
    if (Temporal.Instant.compare(at, latest) > 0) issues.push({ path, code: 'too-far' });
    return at;
  };
  const startsAt = read('startsAt', now);
  const endsAt = read('endsAt', (startsAt ?? now).add({ minutes: MIN_LIVE_MINUTES }));
  return issues.length > 0 ? issues : { startsAt, endsAt };
}
