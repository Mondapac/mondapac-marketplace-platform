import { Temporal } from '@mondapac/shared-kernel';

// The hours and weekdays a promotion runs in (marketing plan PR 2.2): "bread from 18:00", "fruit on
// Tuesdays". The rule is what the clock on the owner's wall shows (ADR-0005): the promotion is on
// whenever that clock reads a time inside the hours. So a time that a clock change skips never comes,
// and an hour that it repeats counts both times. Pure; the zone is stored with the hours.

export const MINUTES_PER_DAY = 1440;
/** ISO weekdays, Monday (1) to Sunday (7). */
export const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const;

/** When a promotion runs, as its owner writes it: without the zone, which the server decides. */
export interface HoursRule {
  /** ISO weekdays, ascending, at least one. */
  readonly weekdays: readonly number[];
  /** Minutes after midnight, 0 to 1439. */
  readonly fromMinute: number;
  /**
   * Minutes after midnight, 1 to 1440, not itself in the hours. Smaller than `fromMinute`, the hours
   * run past midnight and belong to the weekday they start on.
   */
  readonly untilMinute: number;
}

/** A stored rule, with the IANA zone of the owning party. */
export interface PromotionHours extends HoursRule {
  readonly timeZone: string;
}

export const isWholeDay = (hours: HoursRule): boolean =>
  hours.fromMinute === 0 && hours.untilMinute === MINUTES_PER_DAY;

/** A rule that leaves no time out is no rule. */
export const isAlways = (hours: HoursRule): boolean =>
  isWholeDay(hours) && hours.weekdays.length === WEEKDAYS.length;

export const sameHours = (a: PromotionHours | null, b: PromotionHours | null): boolean =>
  a === null || b === null
    ? a === b
    : a.fromMinute === b.fromMinute &&
      a.untilMinute === b.untilMinute &&
      a.timeZone === b.timeZone &&
      a.weekdays.length === b.weekdays.length &&
      a.weekdays.every((day) => b.weekdays.includes(day));

/** Whether the promotion runs now; one without hours always does. */
export function isOpenAt(hours: PromotionHours | null, now: Temporal.Instant): boolean {
  if (hours === null) return true;
  const local = now.toZonedDateTimeISO(hours.timeZone);
  const minute = local.hour * 60 + local.minute;
  const today = local.dayOfWeek;
  const { weekdays, fromMinute, untilMinute } = hours;
  if (fromMinute < untilMinute) {
    return weekdays.includes(today) && minute >= fromMinute && minute < untilMinute;
  }
  const yesterday = today === 1 ? 7 : today - 1;
  return (
    (weekdays.includes(today) && minute >= fromMinute) ||
    (weekdays.includes(yesterday) && minute < untilMinute)
  );
}

/** `HH:MM` as minutes after midnight, or null. */
export function minuteOf(text: unknown): number | null {
  const match = typeof text === 'string' ? /^([01]\d|2[0-3]):([0-5]\d)$/.exec(text) : null;
  return match === null ? null : Number(match[1]) * 60 + Number(match[2]);
}

/** Minutes after midnight as `HH:MM`; the end of the day is `00:00`. */
export function clockText(minute: number): string {
  const inDay = minute % MINUTES_PER_DAY;
  const two = (value: number) => String(value).padStart(2, '0');
  return `${two(Math.floor(inDay / 60))}:${two(inDay % 60)}`;
}

/** More boundaries than a week of hours has: an open promotion closes within it. */
const MAX_BOUNDARIES = 40;

/**
 * When a promotion that runs now stops for the first time: a price made by it is good until then.
 * Null without hours. Open or closed changes only when the clock reads the end or midnight, or
 * when it jumps, so those instants are tried in order; the end of one day can be the start of the
 * next, and a jump can leave out the time the promotion would have been off.
 */
export function closesAt(
  hours: PromotionHours | null,
  now: Temporal.Instant,
): Temporal.Instant | null {
  if (hours === null) return null;
  let at = now;
  for (let step = 0; step < MAX_BOUNDARIES && isOpenAt(hours, at); step += 1) {
    at = nextBoundary(hours, at);
  }
  return at;
}

function nextBoundary(hours: PromotionHours, after: Temporal.Instant): Temporal.Instant {
  const local = after.toZonedDateTimeISO(hours.timeZone);
  const until = hours.untilMinute % MINUTES_PER_DAY;
  const jump = local.getTimeZoneTransition('next');
  const found: Temporal.Instant[] = jump === null ? [] : [jump.toInstant()];
  for (const days of [0, 1]) {
    const midnight = local.toPlainDate().add({ days }).toPlainDateTime();
    for (const wall of [midnight, midnight.add({ minutes: until })]) {
      // A time the clock shows twice is a boundary both times.
      for (const disambiguation of ['earlier', 'later'] as const) {
        found.push(wall.toZonedDateTime(hours.timeZone, { disambiguation }).toInstant());
      }
    }
  }
  return found
    .filter((instant) => Temporal.Instant.compare(instant, after) > 0)
    .reduce((first, instant) => (Temporal.Instant.compare(instant, first) < 0 ? instant : first));
}
