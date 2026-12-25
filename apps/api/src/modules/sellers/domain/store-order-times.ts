import { Temporal } from '@mondapac/shared-kernel';
import {
  closedBetween,
  openSpans,
  STORE_SCHEDULE_WALK_DAYS,
  type OpenSpan,
  type StoreSchedule,
} from './store-schedule';

// Which time a scheduled delivery may use (ADR-0064 decision 4, ADR-0069): the store's open time,
// whether the week is its own or the Market's. Also when the store's next working day ends, which a
// cancel of the platform waits for, and whether a time is left as the week has it, which decides that
// for a store on the Market's week (ADR-0064 decisions 5 and 6). Published with the sellers contract
// like the questions of `store-schedule.ts`. Pure: no clock, no I/O.

const compare = (a: Temporal.Instant, b: Temporal.Instant) => Temporal.Instant.compare(a, b);

/** Spans in order, those that touch or overlap joined into one. */
function joined(spans: readonly OpenSpan[]): readonly OpenSpan[] {
  const result: OpenSpan[] = [];
  for (const span of [...spans].sort((a, b) => compare(a.start, b.start))) {
    const last = result.at(-1);
    if (last !== undefined && compare(span.start, last.end) <= 0) {
      if (compare(span.end, last.end) > 0) {
        result[result.length - 1] = { start: last.start, end: span.end };
      }
    } else {
      result.push(span);
    }
  }
  return result;
}

/** What is left of `spans` once `taken` is cut out of them. */
const without = (spans: readonly OpenSpan[], taken: OpenSpan): readonly OpenSpan[] =>
  spans.flatMap((span) =>
    [
      { start: span.start, end: compare(span.end, taken.start) < 0 ? span.end : taken.start },
      { start: compare(span.start, taken.end) > 0 ? span.start : taken.end, end: span.end },
    ].filter((left) => compare(left.start, left.end) < 0),
  );

/** The time the store's own special days and status speak for. Busy covers no time. */
function coveredTime(schedule: StoreSchedule): readonly OpenSpan[] {
  const { zone, specialDays, closedDays, shortStatus } = schedule;
  return [
    ...specialDays.map(({ date }) =>
      closedBetween({ firstDate: date, lastDate: date, startsAt: null, message: null }, zone),
    ),
    ...(closedDays === null ? [] : [closedBetween(closedDays, zone)]),
    ...(shortStatus?.kind === 'paused'
      ? [{ start: shortStatus.startsAt, end: shortStatus.until }]
      : []),
  ];
}

/** The open time that touches `from` to `to`, in order; not cut to the range. */
function openAround(
  schedule: StoreSchedule,
  from: Temporal.Instant,
  to: Temporal.Instant,
): readonly OpenSpan[] {
  const dateOf = (at: Temporal.Instant) => at.toZonedDateTimeISO(schedule.zone).toPlainDate();
  // From the day before: its evening may still run.
  const first = dateOf(from).subtract({ days: 1 });
  return openSpans(schedule, first, first.until(dateOf(to), { largestUnit: 'days' }).days + 1);
}

/** `spans` joined where they touch and cut to the range `from` to `to`. */
const cutTo = (
  spans: readonly OpenSpan[],
  from: Temporal.Instant,
  to: Temporal.Instant,
): readonly OpenSpan[] =>
  joined(
    spans
      .map((span) => ({
        start: compare(span.start, from) > 0 ? span.start : from,
        end: compare(span.end, to) < 0 ? span.end : to,
      }))
      .filter((span) => compare(span.start, span.end) < 0),
  );

/**
 * The stretches of `from` to `to` a scheduled delivery window may lie in: the store's open time, in
 * order, joined where they touch and cut to the range. A window is on offer when one stretch holds
 * all of it.
 */
export const deliverySpans = (
  schedule: StoreSchedule,
  from: Temporal.Instant,
  to: Temporal.Instant,
): readonly OpenSpan[] =>
  compare(from, to) >= 0 ? [] : cutTo(openAround(schedule, from, to), from, to);

/**
 * Whether no special day, closed days or pause of the store closes any of `from` to `to`. Time that
 * only the week closes does not count, and neither does busy time.
 */
export function isWeekKeptBetween(
  schedule: StoreSchedule,
  from: Temporal.Instant,
  to: Temporal.Instant,
): boolean {
  if (compare(from, to) >= 0) return true;
  const uncovered = coveredTime(schedule).reduce(without, [
    { start: from, end: to },
  ] as readonly OpenSpan[]);
  const [span] = cutTo([...uncovered, ...openAround(schedule, from, to)], from, to);
  return span !== undefined && span.start.equals(from) && span.end.equals(to);
}

/**
 * When the store's next working day ends (ADR-0064 decision 6): the first local date after the date
 * of `after` on which the store opens, up to the end of the last period that starts on it. Closed
 * and paused time is no opening. Null when the walk of {@link STORE_SCHEDULE_WALK_DAYS} finds none.
 */
export function nextWorkingDayEnd(
  schedule: StoreSchedule,
  after: Temporal.Instant,
): Temporal.Instant | null {
  const date = after.toZonedDateTimeISO(schedule.zone).toPlainDate();
  for (let days = 1; days <= STORE_SCHEDULE_WALK_DAYS; days += 1) {
    const last = openSpans(schedule, date.add({ days }), 1).at(-1);
    if (last !== undefined) return last.end;
  }
  return null;
}
