import { Temporal } from '@mondapac/shared-kernel';

// When a store is open (ADR-0064): its weekly hours, special days and status as one schedule, and
// the questions every reader asks of it. The rules live here once, published with the sellers
// contract; no other module copies them. Pure: the instant is an argument, no clock, no I/O.

const DAY_MINUTES = 24 * 60;

/**
 * The most local days a walk covers, well above the longest closing (ADR-0064 decision 7: the
 * closing limit stays at least 14 days under it). Past it the answer is "none", never a guess.
 */
export const STORE_SCHEDULE_WALK_DAYS = 60;

/** Open time that belongs to the day it starts on, also when it passes midnight. */
export interface OpenPeriod {
  /** Minutes after local midnight, 0 to 1439. */
  readonly startMinute: number;
  /** Wall-clock minutes, 1 to 1440: 22:00 plus 360 closes when the clock says 04:00. */
  readonly lengthMinutes: number;
}

export interface WeeklyPeriod extends OpenPeriod {
  /** ISO weekday, 1 Monday to 7 Sunday. */
  readonly startDay: number;
}

/** A local date with its own hours: it replaces the week's entry of that date whole. */
export interface SpecialDay {
  readonly date: Temporal.PlainDate;
  /** Empty: closed that day. */
  readonly periods: readonly OpenPeriod[];
  /** What buyers read beside the date, such as the occasion; null when the store gave none. */
  readonly label: string | null;
}

/** Closed for days: both dates included, in the store's zone. */
export interface ClosedDays {
  readonly firstDate: Temporal.PlainDate;
  readonly lastDate: Temporal.PlainDate;
  /**
   * Set when the closing began on the day it was made: it then stops everything at this instant,
   * also the tail of the evening before. Null: the first date simply has no opening.
   */
  readonly startsAt: Temporal.Instant | null;
  /** Public: what buyers read while the store is closed. */
  readonly message: string | null;
}

/** Busy or paused; never both (ADR-0064 decision 2). */
export type ShortStatus =
  | {
      readonly kind: 'busy';
      readonly startsAt: Temporal.Instant;
      readonly until: Temporal.Instant;
      /** Minutes added to the preparation time of new orders; the hours do not change. */
      readonly extraMinutes: number;
    }
  | {
      readonly kind: 'paused';
      readonly startsAt: Temporal.Instant;
      readonly until: Temporal.Instant;
    };

export interface StoreSchedule {
  /** The store's own IANA zone; every local time and date here is in it (ADR-0005). */
  readonly zone: string;
  /** Whose week it is: the store's own hours, or the Market's for a store that has none. */
  readonly weekOf: 'store' | 'market';
  readonly week: readonly WeeklyPeriod[];
  readonly specialDays: readonly SpecialDay[];
  readonly closedDays: ClosedDays | null;
  readonly shortStatus: ShortStatus | null;
  /** Rises with every change the store makes to its hours or status; 0 before the first. */
  readonly version: number;
}

/** A stretch of open time, from `start` up to but not including `end`. */
export interface OpenSpan {
  readonly start: Temporal.Instant;
  readonly end: Temporal.Instant;
}

export type StoreStatus = 'open' | 'busy' | 'paused' | 'closed';

export interface StoreState {
  /** What the store set. `open` says nothing about the hours: read `openNow` for that. */
  readonly status: StoreStatus;
  /** Inside open time, with paused and closed time taken out. */
  readonly openNow: boolean;
  /**
   * The next planned change of `status` or `openNow`, for a reader that keeps the answer (ADR-0064
   * decision 8: until then or for 60 seconds, whichever is shorter). Null: none inside the walk.
   */
  readonly changesAt: Temporal.Instant | null;
}

const compare = (a: Temporal.Instant, b: Temporal.Instant) => Temporal.Instant.compare(a, b);
const later = (a: Temporal.Instant, b: Temporal.Instant) => (compare(a, b) >= 0 ? a : b);
const earlier = (a: Temporal.Instant, b: Temporal.Instant) => (compare(a, b) <= 0 ? a : b);

const isClosedDate = (closed: ClosedDays | null, date: Temporal.PlainDate): boolean =>
  closed !== null &&
  Temporal.PlainDate.compare(date, closed.firstDate) >= 0 &&
  Temporal.PlainDate.compare(date, closed.lastDate) <= 0;

/** The hours that start on `date`: its special day, else its weekday. Closings are not applied. */
export function periodsOfDate(
  schedule: Pick<StoreSchedule, 'week' | 'specialDays'>,
  date: Temporal.PlainDate,
): readonly OpenPeriod[] {
  const special = schedule.specialDays.find((day) => day.date.equals(date));
  const periods = special?.periods ?? schedule.week.filter((p) => p.startDay === date.dayOfWeek);
  return [...periods].sort((a, b) => a.startMinute - b.startMinute);
}

/** The instant a wall-clock minute of `date` stands for; the clock decides, also on a DST day. */
const instantAt = (date: Temporal.PlainDate, minute: number, zone: string): Temporal.Instant =>
  date
    .toPlainDateTime(Temporal.PlainTime.from('00:00'))
    .add({ minutes: minute })
    .toZonedDateTime(zone)
    .toInstant();

/**
 * The open time of the periods that start on the `days` local dates from `first`, in order,
 * without overlap, and with closed and paused time taken out (precedence: closed, paused, special
 * day, week). Two periods the clock change pushes over each other are counted once.
 */
export function openSpans(
  schedule: StoreSchedule,
  first: Temporal.PlainDate,
  days: number,
): readonly OpenSpan[] {
  const { zone, week, closedDays, shortStatus } = schedule;
  const spans: OpenSpan[] = [];
  // By date, so that a long walk does not search every special day on each date.
  const special = new Map(schedule.specialDays.map((day) => [day.date.toString(), [day]]));
  let covered: Temporal.Instant | null = null;
  const add = (start: Temporal.Instant, end: Temporal.Instant): void => {
    if (compare(start, end) < 0) spans.push({ start, end });
  };
  for (let i = 0; i < days; i += 1) {
    const date = first.add({ days: i });
    const closed = isClosedDate(closedDays, date);
    // A planned closing removes the periods that start on its dates; one made for today lets them
    // run up to the instant it began, and cuts the evening before at that instant too.
    if (closed && closedDays?.startsAt == null) continue;
    const cut =
      closedDays?.startsAt != null && Temporal.PlainDate.compare(date, closedDays.lastDate) <= 0
        ? closedDays.startsAt
        : null;
    for (const period of periodsOfDate(
      { week, specialDays: special.get(date.toString()) ?? [] },
      date,
    )) {
      let start = instantAt(date, period.startMinute, zone);
      let end = instantAt(date, period.startMinute + period.lengthMinutes, zone);
      if (covered !== null) start = later(start, covered);
      if (compare(start, end) >= 0) continue;
      covered = end;
      if (cut !== null) end = earlier(end, cut);
      if (shortStatus?.kind === 'paused') {
        add(start, earlier(end, shortStatus.startsAt));
        add(later(start, shortStatus.until), end);
      } else {
        add(start, end);
      }
    }
  }
  return spans;
}

/** The spans a walk from `at` can meet: a period of the day before may still run. */
const walkFrom = (schedule: StoreSchedule, at: Temporal.Instant): readonly OpenSpan[] =>
  openSpans(
    schedule,
    at.toZonedDateTimeISO(schedule.zone).toPlainDate().subtract({ days: 1 }),
    STORE_SCHEDULE_WALK_DAYS + 1,
  ).filter((span) => compare(span.end, at) > 0);

/** The spans that can hold `at`: those that start on its local date or the day before. */
const spanAt = (schedule: StoreSchedule, at: Temporal.Instant): OpenSpan | undefined =>
  openSpans(
    schedule,
    at.toZonedDateTimeISO(schedule.zone).toPlainDate().subtract({ days: 1 }),
    2,
  ).find((span) => compare(span.start, at) <= 0 && compare(at, span.end) < 0);

/** Whether the store is open at `at`: from an opening, up to but not at the closing. */
export const isStoreOpenAt = (schedule: StoreSchedule, at: Temporal.Instant): boolean =>
  spanAt(schedule, at) !== undefined;

/** `at` itself when the store is open then, else its next opening; null when the walk finds none. */
export function nextOpeningAt(
  schedule: StoreSchedule,
  at: Temporal.Instant,
): Temporal.Instant | null {
  const next = walkFrom(schedule, at)[0];
  return next === undefined ? null : later(next.start, at);
}

/**
 * The open time from `at`, as if no busy time or pause ran: every stretch up to and including the
 * first that ends after `until`. With it a reader can say when the store is back after any pause that
 * ends by `until`. Spans that touch are one stretch; the first may have begun before `at`. Empty when
 * the walk finds none.
 */
export function openTimesPast(
  schedule: StoreSchedule,
  at: Temporal.Instant,
  until: Temporal.Instant,
): readonly OpenSpan[] {
  const stretches: OpenSpan[] = [];
  for (const span of walkFrom({ ...schedule, shortStatus: null }, at)) {
    const last = stretches.at(-1);
    if (last !== undefined && compare(last.end, span.start) === 0) {
      stretches[stretches.length - 1] = { start: last.start, end: span.end };
    } else if (last !== undefined && compare(last.end, until) > 0) {
      break;
    } else {
      stretches.push(span);
    }
  }
  return stretches;
}

/**
 * The first opening that starts on a local date after the date of `at`: the latest a pause may
 * last (ADR-0064 decision 2). A pause in force is left out, closed days are not.
 */
export function firstOpeningOnLaterDate(
  schedule: StoreSchedule,
  at: Temporal.Instant,
): Temporal.Instant | null {
  const tomorrow = at.toZonedDateTimeISO(schedule.zone).toPlainDate().add({ days: 1 });
  const unpaused = { ...schedule, shortStatus: null };
  return openSpans(unpaused, tomorrow, STORE_SCHEDULE_WALK_DAYS)[0]?.start ?? null;
}

/**
 * The instant at which `minutes` of open time have passed since `from`. Open time is real elapsed
 * time, so a clock change inside a period counts at its real length. Null when the walk does not
 * reach it, which a caller treats as "there is no such time", not as a failed read.
 */
export function addOpenMinutes(
  schedule: StoreSchedule,
  from: Temporal.Instant,
  minutes: number,
): Temporal.Instant | null {
  if (!Number.isSafeInteger(minutes) || minutes < 0) return null;
  let left = minutes * 60_000;
  for (const span of walkFrom(schedule, from)) {
    const begin = later(span.start, from);
    const available = span.end.epochMilliseconds - begin.epochMilliseconds;
    if (left <= available) {
      return Temporal.Instant.fromEpochMilliseconds(begin.epochMilliseconds + left);
    }
    left -= available;
  }
  return null;
}

/** The two instants a closing runs between: from its start, to the midnight after its last date. */
export function closedBetween(closed: ClosedDays, zone: string): OpenSpan {
  return {
    start: closed.startsAt ?? instantAt(closed.firstDate, 0, zone),
    end: instantAt(closed.lastDate, DAY_MINUTES, zone),
  };
}

/**
 * Whether a closing that holds at `at` may still wait for the evening before it: a planned one, in
 * the two days after its start (a period lasts at most a day, and starts the day before). Only then
 * does {@link storeBreakAt} depend on the hours.
 */
export function eveningBeforeMayRun(
  closed: ClosedDays,
  zone: string,
  at: Temporal.Instant,
): boolean {
  const { start, end } = closedBetween(closed, zone);
  return (
    closed.startsAt === null &&
    compare(start, at) <= 0 &&
    compare(at, earlier(end, start.add({ hours: 48 }))) < 0
  );
}

/** What the store is doing at `at`, and until when that answer holds. */
export function storeStateAt(schedule: StoreSchedule, at: Temporal.Instant): StoreState {
  const holds = (span: OpenSpan) => compare(span.start, at) <= 0 && compare(at, span.end) < 0;
  const closed =
    schedule.closedDays === null ? null : closedBetween(schedule.closedDays, schedule.zone);
  const short =
    schedule.shortStatus === null
      ? null
      : { start: schedule.shortStatus.startsAt, end: schedule.shortStatus.until };
  const spans = walkFrom(schedule, at);
  const openNow = spans[0] !== undefined && holds(spans[0]);
  // The evening before a planned closing runs to its end: closed only once it is over.
  const status: StoreStatus =
    closed !== null && holds(closed) && !openNow
      ? 'closed'
      : short !== null && holds(short)
        ? schedule.shortStatus!.kind
        : 'open';
  // Spans that touch are one stretch: the store does not close between them.
  let edge = openNow ? spans[0]!.end : (spans[0]?.start ?? null);
  if (openNow) {
    for (const span of spans.slice(1)) {
      if (edge === null || compare(span.start, edge) !== 0) break;
      edge = span.end;
    }
  }
  const changes = [edge, closed?.start, closed?.end, short?.start, short?.end].filter(
    (one): one is Temporal.Instant => one != null && compare(one, at) > 0,
  );
  return {
    status,
    openNow,
    changesAt: changes.length === 0 ? null : changes.reduce(earlier),
  };
}

/** A pause or closed days in force, and when they end by themselves. */
export type StoreBreak =
  | { readonly kind: 'paused'; readonly until: Temporal.Instant }
  | {
      readonly kind: 'closed';
      /** The last closed local date of the store; `until` is the midnight after it. */
      readonly lastDate: Temporal.PlainDate;
      readonly until: Temporal.Instant;
    };

/**
 * The break the store is on at `at`, or null: the `paused` and `closed` of {@link storeStateAt}
 * without its 60-day walk, for a reader of thousands of stores. A store that is only outside its
 * opening hours is not on a break.
 */
export function storeBreakAt(schedule: StoreSchedule, at: Temporal.Instant): StoreBreak | null {
  const { zone, closedDays, shortStatus } = schedule;
  const holds = (start: Temporal.Instant, end: Temporal.Instant) =>
    compare(start, at) <= 0 && compare(at, end) < 0;
  if (closedDays !== null) {
    const { start, end } = closedBetween(closedDays, zone);
    // The evening before a planned closing runs to its end.
    if (holds(start, end) && !isStoreOpenAt(schedule, at)) {
      return { kind: 'closed', lastDate: closedDays.lastDate, until: end };
    }
  }
  return shortStatus?.kind === 'paused' && holds(shortStatus.startsAt, shortStatus.until)
    ? { kind: 'paused', until: shortStatus.until }
    : null;
}

/**
 * The Market's business hours (days, opening, closing) as a week. Null when they are malformed: no
 * day, or an opening that is not before the closing.
 */
export function weekOfBusinessHours(hours: {
  readonly days: readonly number[];
  readonly open: string;
  readonly close: string;
}): readonly WeeklyPeriod[] | null {
  const minuteOf = (text: string): number => {
    const time = Temporal.PlainTime.from(text);
    return time.hour * 60 + time.minute;
  };
  const startMinute = minuteOf(hours.open);
  const lengthMinutes = minuteOf(hours.close) - startMinute;
  if (hours.days.length === 0 || lengthMinutes <= 0) return null;
  return hours.days.map((startDay) => ({ startDay, startMinute, lengthMinutes }));
}
