import { err, ok, Temporal, type Result } from '@mondapac/shared-kernel';
import { parseStoreLine } from './store-about';
import {
  openSpans,
  periodsOfDate,
  STORE_SCHEDULE_WALK_DAYS,
  type OpenPeriod,
  type SpecialDay,
  type StoreSchedule,
  type WeeklyPeriod,
} from './store-schedule';

// What a store may save as its hours (ADR-0064 decisions 2 and 7). The checks run in the unit that
// writes, under the store's row lock. Pure: "today" is an argument.

const DAY_MINUTES = 24 * 60;
const WEEK_MINUTES = 7 * DAY_MINUTES;

/** The most characters of a special day's name and of a closing's message, both public. */
export const SPECIAL_DAY_LABEL_MAX = 60;
export const CLOSING_MESSAGE_MAX = 140;

/** The Market's limits (ADR-0064 decision 10); configuration, never a constant of the core. */
export interface StoreHoursLimits {
  readonly periodsPerDayMax: number;
  readonly specialDaysMax: number;
  /** How far ahead a special day or a closing may lie, in days. */
  readonly daysAheadMax: number;
  /** The longest busy time or pause, in minutes. */
  readonly pauseMaxMinutes: number;
  /** The extra preparation minutes a busy store may choose from. */
  readonly busyStepsMinutes: readonly number[];
  /** The longest closing, in days, both dates included. */
  readonly closedDaysMax: number;
}

export interface StoreHours {
  /** Null: the store has no hours of its own and follows the Market's. Never an empty list. */
  readonly week: readonly WeeklyPeriod[] | null;
  readonly specialDays: readonly SpecialDay[];
}

export interface HoursProblem {
  readonly path: string;
  readonly code: string;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isInt = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;

const onlyKeys = (value: Record<string, unknown>, keys: readonly string[]): boolean =>
  Object.keys(value).every((key) => keys.includes(key));

function parsePeriod(raw: unknown, path: string, extraKeys: readonly string[]) {
  const problems: HoursProblem[] = [];
  if (!isRecord(raw) || !onlyKeys(raw, ['startMinute', 'lengthMinutes', ...extraKeys])) {
    return { problems: [{ path, code: 'type' }], period: null };
  }
  const { startMinute, lengthMinutes } = raw;
  if (!isInt(startMinute, 0, DAY_MINUTES - 1)) {
    problems.push({ path: `${path}.startMinute`, code: 'range' });
  }
  if (!isInt(lengthMinutes, 1, DAY_MINUTES)) {
    problems.push({ path: `${path}.lengthMinutes`, code: 'range' });
  }
  return problems.length > 0
    ? { problems, period: null }
    : {
        problems,
        period: { startMinute: startMinute as number, lengthMinutes: lengthMinutes as number },
      };
}

/** An ISO calendar date such as `2027-03-20`, and nothing else `PlainDate.from` would accept. */
export function parseLocalDate(raw: unknown): Temporal.PlainDate | null {
  if (typeof raw !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
  try {
    return Temporal.PlainDate.from(raw, { overflow: 'reject' });
  } catch {
    return null;
  }
}

function parseWeek(
  raw: unknown,
  limits: StoreHoursLimits,
  problems: HoursProblem[],
): readonly WeeklyPeriod[] | null {
  if (raw === null) return null;
  if (!Array.isArray(raw) || raw.length > 7 * limits.periodsPerDayMax) {
    problems.push({ path: 'week', code: Array.isArray(raw) ? 'too-many' : 'type' });
    return null;
  }
  // To stop orders a store closes for days; a week without an open day is never saved.
  if (raw.length === 0) {
    problems.push({ path: 'week', code: 'no-open-day' });
    return null;
  }
  const week: { readonly index: number; readonly period: WeeklyPeriod }[] = [];
  (raw as unknown[]).forEach((entry, index) => {
    const path = `week.${index}`;
    const parsed = parsePeriod(entry, path, ['startDay']);
    problems.push(...parsed.problems);
    if (parsed.period === null) return;
    const { startDay } = entry as { startDay?: unknown };
    if (!isInt(startDay, 1, 7)) problems.push({ path: `${path}.startDay`, code: 'range' });
    else week.push({ index, period: { startDay, ...parsed.period } });
  });
  if (problems.length > 0) return null;
  for (let day = 1; day <= 7; day += 1) {
    if (week.filter(({ period }) => period.startDay === day).length > limits.periodsPerDayMax) {
      problems.push({ path: 'week', code: 'too-many' });
      return null;
    }
  }
  // One circle of a week, so Sunday night meets Monday morning. Touching is allowed.
  const startOf = ({ period }: (typeof week)[number]) =>
    (period.startDay - 1) * DAY_MINUTES + period.startMinute;
  const sorted = [...week].sort((a, b) => startOf(a) - startOf(b));
  sorted.forEach((entry, i) => {
    const next = sorted[(i + 1) % sorted.length]!;
    const nextStart = startOf(next) + (i + 1 === sorted.length ? WEEK_MINUTES : 0);
    if (startOf(entry) + entry.period.lengthMinutes > nextStart) {
      problems.push({ path: `week.${next.index}`, code: 'overlap' });
    }
  });
  return sorted.map(({ period }) => period);
}

function parseSpecialDays(
  raw: unknown,
  limits: StoreHoursLimits,
  today: Temporal.PlainDate,
  problems: HoursProblem[],
): readonly SpecialDay[] {
  if (!Array.isArray(raw) || raw.length > limits.specialDaysMax) {
    problems.push({ path: 'specialDays', code: Array.isArray(raw) ? 'too-many' : 'type' });
    return [];
  }
  const latest = today.add({ days: limits.daysAheadMax });
  const seen = new Set<string>();
  return (raw as unknown[]).flatMap((entry, index): SpecialDay[] => {
    const path = `specialDays.${index}`;
    const found = problems.length;
    if (!isRecord(entry) || !onlyKeys(entry, ['date', 'periods', 'label'])) {
      problems.push({ path, code: 'type' });
      return [];
    }
    const date = parseLocalDate(entry['date']);
    if (date === null) problems.push({ path: `${path}.date`, code: 'format' });
    else if (Temporal.PlainDate.compare(date, today) < 0) {
      problems.push({ path: `${path}.date`, code: 'past' });
    } else if (Temporal.PlainDate.compare(date, latest) > 0) {
      problems.push({ path: `${path}.date`, code: 'too-far' });
    } else if (seen.has(date.toString()))
      problems.push({ path: `${path}.date`, code: 'duplicate' });
    else seen.add(date.toString());

    const label = parseStoreLine(entry['label'], SPECIAL_DAY_LABEL_MAX);
    if (!label.ok) problems.push({ path: `${path}.label`, code: label.error.rule });

    const sent = entry['periods'];
    const periods: OpenPeriod[] = [];
    if (!Array.isArray(sent) || sent.length > limits.periodsPerDayMax) {
      problems.push({ path: `${path}.periods`, code: Array.isArray(sent) ? 'too-many' : 'type' });
    } else {
      (sent as unknown[]).forEach((one, i) => {
        const parsed = parsePeriod(one, `${path}.periods.${i}`, []);
        problems.push(...parsed.problems);
        if (parsed.period !== null) periods.push(parsed.period);
      });
    }
    if (problems.length > found || date === null || !label.ok) return [];
    periods.sort((a, b) => a.startMinute - b.startMinute);
    if (overlaps(periods)) problems.push({ path: `${path}.periods`, code: 'overlap' });
    return [{ date, periods, label: label.value }];
  });
}

const endOf = (period: OpenPeriod): number => period.startMinute + period.lengthMinutes;
const overlaps = (sorted: readonly OpenPeriod[]): boolean =>
  sorted.some((period, i) => i > 0 && endOf(sorted[i - 1]!) > period.startMinute);

/** What the store sent, parsed whole; every problem names its path, never a value. */
export function parseStoreHours(
  input: { readonly week?: unknown; readonly specialDays?: unknown },
  limits: StoreHoursLimits,
  today: Temporal.PlainDate,
): Result<StoreHours, readonly HoursProblem[]> {
  const problems: HoursProblem[] = [];
  const week = parseWeek(input.week, limits, problems);
  const specialDays = parseSpecialDays(input.specialDays, limits, today, problems);
  if (problems.length > 0) return err(problems);
  return ok({
    week,
    specialDays: [...specialDays].sort((a, b) => Temporal.PlainDate.compare(a.date, b.date)),
  });
}

const samePeriods = (a: readonly OpenPeriod[], b: readonly OpenPeriod[]): boolean =>
  a.length === b.length &&
  a.every(
    (one, i) => one.startMinute === b[i]!.startMinute && one.lengthMinutes === b[i]!.lengthMinutes,
  );

/** Whether two sorted sets of hours say the same, so that a save would change nothing. */
export function sameStoreHours(a: StoreHours, b: StoreHours): boolean {
  const sameWeek =
    a.week === null || b.week === null
      ? a.week === b.week
      : samePeriods(a.week, b.week) &&
        a.week.every((period, i) => period.startDay === b.week![i]!.startDay);
  return (
    sameWeek &&
    a.specialDays.length === b.specialDays.length &&
    a.specialDays.every((day, i) => {
      const other = b.specialDays[i]!;
      return (
        day.date.equals(other.date) &&
        day.label === other.label &&
        samePeriods(day.periods, other.periods)
      );
    })
  );
}

/**
 * The special days whose hours run into the day before or the day after, by index in `sent`.
 * `schedule` holds the hours as they would be saved, with yesterday's special day when there was
 * one: its evening may still run.
 */
export function specialDayOverlaps(
  schedule: Pick<StoreSchedule, 'week' | 'specialDays'>,
  sent: readonly SpecialDay[],
): readonly HoursProblem[] {
  const runsInto = (date: Temporal.PlainDate): boolean => {
    const last = periodsOfDate(schedule, date).at(-1);
    const first = periodsOfDate(schedule, date.add({ days: 1 }))[0];
    return (
      last !== undefined && first !== undefined && endOf(last) > DAY_MINUTES + first.startMinute
    );
  };
  return sent.flatMap(({ date }, index) => [
    ...(runsInto(date.subtract({ days: 1 }))
      ? [{ path: `specialDays.${index}`, code: 'overlap-day-before' }]
      : []),
    ...(runsInto(date) ? [{ path: `specialDays.${index}`, code: 'overlap-day-after' }] : []),
  ]);
}

/**
 * The longest stretch, in days, a store chose to be closed: closed special days and closed dates
 * that follow each other, with only weekly days off between them, count as one (ADR-0064 decision
 * 7), from the first chosen date to the last. A day with hours of its own ends the stretch.
 */
export function longestChosenClosing(
  schedule: Pick<StoreSchedule, 'week' | 'specialDays' | 'closedDays'>,
): number {
  const { closedDays } = schedule;
  const chosen = new Set(
    schedule.specialDays
      .filter((day) => day.periods.length === 0)
      .map((day) => day.date.toString()),
  );
  if (closedDays !== null) {
    for (
      let date = closedDays.firstDate;
      Temporal.PlainDate.compare(date, closedDays.lastDate) <= 0;
      date = date.add({ days: 1 })
    ) {
      chosen.add(date.toString());
    }
  }
  const dates = [...chosen].sort().map((date) => Temporal.PlainDate.from(date));
  let longest = 0;
  let start = dates[0];
  dates.forEach((date, i) => {
    const before = dates[i - 1];
    if (before !== undefined) {
      const gap = before.until(date, { largestUnit: 'days' }).days;
      const joined = Array.from({ length: gap - 1 }, (_, n) => before.add({ days: n + 1 })).every(
        (between) => periodsOfDate(schedule, between).length === 0,
      );
      if (!joined) start = date;
    }
    longest = Math.max(longest, start!.until(date, { largestUnit: 'days' }).days + 1);
  });
  return longest;
}

/**
 * Whether an order paid at any time from `today` on finds `minutes` of open time inside the walk
 * (ADR-0064 decision 7). Every start date up to the last special or closed one is tried; after
 * them the week only repeats. A pause is left out: it is short and passes.
 */
export function openMinutesAlwaysReachable(
  schedule: StoreSchedule,
  today: Temporal.PlainDate,
  minutes: number,
): boolean {
  const last = [
    today,
    ...schedule.specialDays.map((day) => day.date),
    ...(schedule.closedDays === null ? [] : [schedule.closedDays.lastDate]),
  ].reduce((a, b) => (Temporal.PlainDate.compare(a, b) >= 0 ? a : b));
  // A week more than the last changed day, so that every weekday is tried on the plain week.
  const starts = today.until(last, { largestUnit: 'days' }).days + 8;
  const zoneMidnight = (day: number) =>
    today.add({ days: day }).toZonedDateTime(schedule.zone).epochMilliseconds;
  const spans = openSpans(
    { ...schedule, shortStatus: null },
    today,
    starts + STORE_SCHEDULE_WALK_DAYS,
  );
  const needed = minutes * 60_000;
  let begin = 0;
  let end = 0;
  let sum = 0;
  // The worst start on a date is its last moment: the walk then has the dates after it only.
  for (let day = 0; day < starts; day += 1) {
    const from = zoneMidnight(day + 1);
    const to = zoneMidnight(day + STORE_SCHEDULE_WALK_DAYS);
    while (end < spans.length && spans[end]!.start.epochMilliseconds < to) {
      sum += lengthOf(spans[end]!);
      end += 1;
    }
    while (begin < end && spans[begin]!.start.epochMilliseconds < from) {
      sum -= lengthOf(spans[begin]!);
      begin += 1;
    }
    if (sum < needed) return false;
  }
  return true;
}

const lengthOf = (span: { readonly start: Temporal.Instant; readonly end: Temporal.Instant }) =>
  span.end.epochMilliseconds - span.start.epochMilliseconds;
