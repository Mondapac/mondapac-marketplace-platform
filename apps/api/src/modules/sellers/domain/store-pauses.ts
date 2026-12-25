import { Temporal } from '@mondapac/shared-kernel';
import { openSpans, type OpenSpan, type StoreSchedule } from './store-schedule';
import { PAUSE_REASONS, type PauseReason } from './store-status';

// How much a store was paused lately, for the admin (ADR-0064 decision 10; seller panel upgrade
// PR 1.7). Pure: the instants are arguments.

/** The days the total looks back. */
export const PAUSE_TOTAL_DAYS = 30;

/** One pause of the history. */
export interface PastPause {
  readonly startsAt: Temporal.Instant;
  readonly until: Temporal.Instant;
  /** When a member ended or replaced it; null: not ended by hand, also after it ran out. */
  readonly endedAt: Temporal.Instant | null;
  readonly reason: PauseReason;
}

export interface PauseTotal {
  readonly count: number;
  /** Whole minutes on the clock, nights included. */
  readonly minutes: number;
}

export interface PauseTotals extends PauseTotal {
  readonly from: Temporal.Instant;
  readonly to: Temporal.Instant;
  /**
   * The part inside opening hours, by the hours the store has now: earlier hours are not kept. A
   * closing for days takes nothing off: the hours count as if the store had not closed.
   */
  readonly openMinutes: number;
  /** The reasons given, longest first. */
  readonly reasons: readonly (PauseTotal & { readonly reason: PauseReason })[];
}

const compare = (a: Temporal.Instant, b: Temporal.Instant) => Temporal.Instant.compare(a, b);
const earlier = (a: Temporal.Instant, b: Temporal.Instant) => (compare(a, b) <= 0 ? a : b);
const later = (a: Temporal.Instant, b: Temporal.Instant) => (compare(a, b) >= 0 ? a : b);
const lengthOf = ({ start, end }: OpenSpan) => end.epochMilliseconds - start.epochMilliseconds;
const minutesOf = (milliseconds: number) => Math.round(milliseconds / 60_000);

/** The pauses of the last {@link PAUSE_TOTAL_DAYS} days up to `now`, cut to that window. */
export function pauseTotals(
  pauses: readonly PastPause[],
  schedule: StoreSchedule,
  now: Temporal.Instant,
): PauseTotals {
  const from = pauseWindowStart(now);
  const spans = pauses.flatMap(({ startsAt, until, endedAt, reason }) => {
    const start = later(startsAt, from);
    const end = earlier(earlier(until, endedAt ?? until), now);
    return compare(start, end) < 0 ? [{ start, end, reason }] : [];
  });
  const first = from.toZonedDateTimeISO(schedule.zone).toPlainDate().subtract({ days: 1 });
  const open = openSpans(
    { ...schedule, closedDays: null, shortStatus: null },
    first,
    PAUSE_TOTAL_DAYS + 2,
  );
  const openLength = spans.reduce(
    (sum, span) =>
      sum +
      open.reduce((inside, hours) => {
        const start = later(span.start, hours.start);
        const end = earlier(span.end, hours.end);
        return compare(start, end) < 0 ? inside + lengthOf({ start, end }) : inside;
      }, 0),
    0,
  );
  const totalOf = (list: readonly OpenSpan[]): PauseTotal => ({
    count: list.length,
    minutes: minutesOf(list.reduce((sum, span) => sum + lengthOf(span), 0)),
  });
  return {
    from,
    to: now,
    ...totalOf(spans),
    openMinutes: minutesOf(openLength),
    reasons: PAUSE_REASONS.map((reason) => ({
      reason,
      ...totalOf(spans.filter((span) => span.reason === reason)),
    }))
      .filter(({ count }) => count > 0)
      .sort((a, b) => b.minutes - a.minutes),
  };
}

export const pauseWindowStart = (now: Temporal.Instant): Temporal.Instant =>
  now.subtract({ hours: PAUSE_TOTAL_DAYS * 24 });
