import { Temporal } from '@mondapac/shared-kernel';
import { at, closedObject, list, oneOf, problem, type Problems } from './fields';

// The weekly recurring schedule of a showcase (showcases phase 5, design v5 section 5, «زمان‌بندی
// تکرارشونده»): on the chosen days of the week, from a start time to an end time in the Market's
// time zone, inside the showcase's window, which then must have an end date. The presets
// (weekend, Ramadan, Eid) only name what the admin chose: their days and hours are the admin's,
// and the dates of Ramadan and Eid are the window the admin sets. Nothing here names a country,
// a calendar or a religion's dates.

/** ISO weekdays: 1 Monday to 7 Sunday. */
export type Weekday = 1 | 2 | 3 | 4 | 5 | 6 | 7;
export const WEEKDAYS: readonly Weekday[] = [1, 2, 3, 4, 5, 6, 7];

/** The label a schedule was made from; `custom` when the admin made it by hand. */
export const RECURRENCE_PRESETS = ['custom', 'weekend', 'ramadan', 'eid'] as const;
export type RecurrencePreset = (typeof RECURRENCE_PRESETS)[number];
/** Presets that stand for dates the admin sets: the window needs a start and an end. */
const DATED_PRESETS: readonly RecurrencePreset[] = ['ramadan', 'eid'];

export interface ShowcaseRecurrence {
  readonly preset: RecurrencePreset;
  /** Distinct, in week order. A slot that runs past midnight starts on these days. */
  readonly days: readonly Weekday[];
  /** `HH:MM`, 00:00 to 23:59, Market time. */
  readonly from: string;
  /**
   * `HH:MM`, 00:01 to 24:00 (end of day), Market time. Earlier than `from`: the slot runs past
   * midnight and ends on the next day.
   */
  readonly to: string;
}

const CLOCK = /^([01][0-9]|2[0-3]):([0-5][0-9])$/u;
const minutesOf = (value: string): number =>
  value === '24:00' ? 24 * 60 : Number(value.slice(0, 2)) * 60 + Number(value.slice(3, 5));

/** Reads a recurrence of a window body; null (none) when absent or null. */
export function parseRecurrence(
  problems: Problems,
  path: string,
  value: unknown,
): ShowcaseRecurrence | null {
  if (value === undefined || value === null) return null;
  const before = problems.length;
  if (!closedObject(problems, path, value, ['preset', 'days', 'from', 'to'])) return null;
  const preset =
    value.preset === undefined
      ? 'custom'
      : oneOf(problems, at(path, 'preset'), value.preset, RECURRENCE_PRESETS);
  const days = list(problems, at(path, 'days'), value.days, 1, 7, (itemPath, entry) => {
    if (typeof entry !== 'number' || !(WEEKDAYS as readonly number[]).includes(entry)) {
      problem(problems, itemPath, 'enum');
      return null;
    }
    return entry as Weekday;
  });
  if (days !== null && new Set(days).size !== days.length)
    problem(problems, at(path, 'days'), 'duplicate');
  const from = typeof value.from === 'string' && CLOCK.test(value.from) ? value.from : null;
  if (from === null) problem(problems, at(path, 'from'), 'format');
  const to =
    typeof value.to === 'string' && (value.to === '24:00' || CLOCK.test(value.to))
      ? value.to
      : null;
  if (to === null || to === '00:00') problem(problems, at(path, 'to'), 'format');
  else if (from !== null && minutesOf(to) === minutesOf(from)) {
    problem(problems, at(path, 'to'), 'same-as-from');
  }
  if (
    problems.length > before ||
    preset === null ||
    days === null ||
    from === null ||
    to === null
  ) {
    return null;
  }
  return { preset, days: [...days].sort((a, b) => a - b), from, to };
}

/** What a recurrence needs of its window (the window's own checks are the caller's). */
export function recurrenceWindowProblems(
  problems: Problems,
  path: string,
  recurrence: ShowcaseRecurrence,
  window: { readonly startsAt: Temporal.Instant | null; readonly endsAt: Temporal.Instant | null },
): void {
  // "Weekly, with an end date" (design): a recurring showcase never runs for ever.
  if (window.endsAt === null) problem(problems, at(path, 'endsAt'), 'required-with-recurrence');
  if (DATED_PRESETS.includes(recurrence.preset) && window.startsAt === null) {
    problem(problems, at(path, 'startsAt'), 'required-with-preset');
  }
}

/** The JSON the `recurrence` column keeps (the same shape; checked by the database too). */
export const storedRecurrence = (recurrence: ShowcaseRecurrence) => ({
  preset: recurrence.preset,
  days: [...recurrence.days],
  from: recurrence.from,
  to: recurrence.to,
});

/**
 * What an unreadable stored recurrence reads as: no day, so the showcase is never in a slot and
 * buyers never see it (fail closed, never "always on"), while the admin list still loads (Mojtaba,
 * review of PR 2047). The database's CHECKs leave nothing but a repeated day, which is folded.
 */
export const UNREADABLE_RECURRENCE: ShowcaseRecurrence = Object.freeze({
  preset: 'custom',
  days: Object.freeze([]),
  from: '00:00',
  to: '00:01',
});

/** Reads the stored column back; null when it is absent, {@link UNREADABLE_RECURRENCE} when bad. */
export function readRecurrence(stored: unknown): ShowcaseRecurrence | null {
  if (stored === null || stored === undefined) return null;
  const problems: Problems = [];
  // A repeated day is harmless once folded (the database cannot refuse repeats; Mojtaba).
  const folded =
    typeof stored === 'object' &&
    !Array.isArray(stored) &&
    Array.isArray((stored as { days?: unknown }).days)
      ? { ...stored, days: [...new Set((stored as { days: unknown[] }).days)] }
      : stored;
  const parsed = parseRecurrence(problems, 'recurrence', folded);
  if (parsed === null || problems.length > 0) return UNREADABLE_RECURRENCE;
  return parsed;
}

const wallClock = (date: Temporal.PlainDate, time: string, zone: string): Temporal.Instant =>
  time === '24:00'
    ? date.add({ days: 1 }).toZonedDateTime({ timeZone: zone }).toInstant()
    : date
        .toZonedDateTime({ timeZone: zone, plainTime: Temporal.PlainTime.from(time) })
        .toInstant();

/**
 * When the slot that starts on `day` ends: its `to` on the same day of the Market's clock (`24:00`
 * is the next day's start), or on the next day when `to` is not after `from`.
 */
export const slotEndOf = (
  slot: Pick<ShowcaseRecurrence, 'from' | 'to'>,
  day: Temporal.PlainDate,
  zone: string,
): Temporal.Instant =>
  wallClock(minutesOf(slot.to) > minutesOf(slot.from) ? day : day.add({ days: 1 }), slot.to, zone);

/**
 * Whether the recurrence shows at `now` in the Market's `zone`, and when the current slot ends
 * (null when it does not show). Wall-clock times: on a daylight-saving change a slot keeps its
 * local hours. Pure.
 */
export function recurrenceSlotAt(
  recurrence: ShowcaseRecurrence,
  now: Temporal.Instant,
  zone: string,
): { readonly active: boolean; readonly endsAt: Temporal.Instant | null } {
  const local = now.toZonedDateTimeISO(zone);
  const today = local.toPlainDate();
  const minute = local.hour * 60 + local.minute;
  const from = minutesOf(recurrence.from);
  const to = minutesOf(recurrence.to);
  const on = (day: number) => (recurrence.days as readonly number[]).includes(day);
  if (to > from) {
    if (on(local.dayOfWeek) && minute >= from && minute < to) {
      return { active: true, endsAt: wallClock(today, recurrence.to, zone) };
    }
    return { active: false, endsAt: null };
  }
  // Past midnight: today's slot from `from`, or yesterday's slot until `to`.
  if (on(local.dayOfWeek) && minute >= from) {
    return { active: true, endsAt: wallClock(today.add({ days: 1 }), recurrence.to, zone) };
  }
  const yesterday = today.subtract({ days: 1 }).dayOfWeek;
  if (on(yesterday) && minute < to) {
    return { active: true, endsAt: wallClock(today, recurrence.to, zone) };
  }
  return { active: false, endsAt: null };
}
