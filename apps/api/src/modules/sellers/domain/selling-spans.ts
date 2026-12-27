import { intersectSpans, spansOutside, Temporal, type TimeSpan } from '@mondapac/shared-kernel';
import { closedBetween, type ClosedDays } from './store-schedule';

/** What a store set that stopped its orders in some time, ended or not. A busy status stops none. */
export interface StoreBreakHistory {
  readonly pauses: readonly {
    readonly startsAt: Temporal.Instant;
    readonly until: Temporal.Instant;
    readonly endedAt: Temporal.Instant | null;
  }[];
  readonly closings: readonly (Omit<ClosedDays, 'message'> & {
    readonly endedAt: Temporal.Instant | null;
  })[];
  /** The special days without any opening. */
  readonly closedDates: readonly Temporal.PlainDate[];
}

const earlier = (a: Temporal.Instant, b: Temporal.Instant | null): Temporal.Instant =>
  b === null || Temporal.Instant.compare(a, b) <= 0 ? a : b;

/**
 * The time from `from` to `now` in which the store could sell: approved, and neither paused nor closed
 * for days. Dates are those of `zone`. The hours of a normal day are not looked at: a shop that is shut
 * at night still offers its price. The last span is open while the store still can. Throws a
 * `RangeError` for a zone this server does not know.
 */
export function sellingSpans(
  approved: readonly TimeSpan[],
  breaks: StoreBreakHistory,
  zone: string,
  from: Temporal.Instant,
  now: Temporal.Instant,
): readonly TimeSpan[] {
  // Checked for a store without a break too: its days would not be known.
  from.toZonedDateTimeISO(zone);
  const days = (closed: Omit<ClosedDays, 'message'>, endedAt: Temporal.Instant | null) => {
    const { start, end } = closedBetween({ ...closed, message: null }, zone);
    return { from: start, to: earlier(end, endedAt) };
  };
  const off: TimeSpan[] = [
    ...breaks.pauses.map(({ startsAt, until, endedAt }) => ({
      from: startsAt,
      to: earlier(until, endedAt),
    })),
    ...breaks.closings.map(({ endedAt, ...closed }) => days(closed, endedAt)),
    ...breaks.closedDates.map((date) =>
      days({ firstDate: date, lastDate: date, startsAt: null }, null),
    ),
  ];
  return intersectSpans(approved, spansOutside(off, from)).flatMap((span) => {
    if (Temporal.Instant.compare(span.from, now) > 0) return [];
    // What is planned after now says nothing about the time until now.
    const lasts = span.to === null || Temporal.Instant.compare(span.to, now) > 0;
    return [lasts ? { from: span.from, to: null } : span];
  });
}
