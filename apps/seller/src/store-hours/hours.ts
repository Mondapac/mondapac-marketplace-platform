import type { OpenPeriod, SpecialDay, StoreHoursView, WeeklyPeriod } from './types.ts';

// The rules of the Opening hours page, without a screen: what the member edits (clock times), what
// the API takes (minutes), and the checks a save would fail. The API checks all of it again.

const DAY = 1440;
const WEEK = 7 * DAY;
export const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const;

/** Two clock times, "HH:MM"; '' while a field is empty. The end may be on the next day. */
export interface PeriodDraft {
  readonly start: string;
  readonly end: string;
}

export interface DayDraft {
  readonly open: boolean;
  /** Kept while the day is closed, so that opening it again brings them back. */
  readonly periods: readonly PeriodDraft[];
}

/** Special days in a row with the same hours and the same name, shown as one. */
export interface SpecialGroup {
  readonly first: string;
  readonly last: string;
  /** Empty: closed. */
  readonly periods: readonly PeriodDraft[];
  readonly label: string;
}

export interface HoursDraft {
  /** Off: the store follows the Market's hours. */
  readonly own: boolean;
  /** Monday to Sunday. */
  readonly week: readonly DayDraft[];
  readonly special: readonly SpecialGroup[];
}

/** Why hours cannot be saved. `day` and `other` are weekdays, `at` a clock time. */
export type PeriodProblem =
  | { readonly code: 'incomplete' | 'overlap-same-day' }
  | {
      readonly code: 'overlap-next-day';
      readonly day: number;
      readonly other: number;
      readonly at: string;
    };

// --- clock times

export function minuteOf(clock: string): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(clock);
  return match === null ? null : Number(match[1]) * 60 + Number(match[2]);
}

export function clockOf(minute: number): string {
  const inDay = ((minute % DAY) + DAY) % DAY;
  const two = (value: number) => String(value).padStart(2, '0');
  return `${two(Math.floor(inDay / 60))}:${two(inDay % 60)}`;
}

/** The period in minutes; null while a time is missing. The same time twice is a whole day. */
export function periodOf({ start, end }: PeriodDraft): OpenPeriod | null {
  const from = minuteOf(start);
  const to = minuteOf(end);
  if (from === null || to === null) return null;
  return { startMinute: from, lengthMinutes: (to - from + DAY) % DAY || DAY };
}

const draftOf = ({ startMinute, lengthMinutes }: OpenPeriod): PeriodDraft => ({
  start: clockOf(startMinute),
  end: clockOf(startMinute + lengthMinutes),
});

/** What to say beside a period: it ends at midnight, on the next day, or lasts a whole day. */
export function spanOf(period: PeriodDraft): 'whole-day' | 'midnight' | 'next-day' | null {
  const read = periodOf(period);
  if (read === null) return null;
  const end = read.startMinute + read.lengthMinutes;
  if (read.lengthMinutes === DAY) return 'whole-day';
  if (end === DAY) return 'midnight';
  return end > DAY ? 'next-day' : null;
}

const byStart = (a: OpenPeriod, b: OpenPeriod) => a.startMinute - b.startMinute;

/** The complete periods, in order. */
const read = (periods: readonly PeriodDraft[]): readonly OpenPeriod[] =>
  periods
    .map(periodOf)
    .filter((one) => one !== null)
    .sort(byStart);

// --- dates (text "2027-03-20"; the arithmetic is on UTC midnights, so no zone can move a day)

const utc = (date: string) => Date.parse(`${date}T00:00:00Z`);

export const addDays = (date: string, days: number): string =>
  new Date(utc(date) + days * 86_400_000).toISOString().slice(0, 10);

/** Days from one date to another, both counted; 0 or less when they are the wrong way round. */
export const daysBetween = (first: string, last: string): number =>
  Math.round((utc(last) - utc(first)) / 86_400_000) + 1;

/** ISO weekday, 1 Monday to 7 Sunday. */
export const weekdayOf = (date: string): number => ((new Date(utc(date)).getUTCDay() + 6) % 7) + 1;

export const isDate = (text: string): boolean =>
  /^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(utc(text));

const datesOf = ({ first, last }: Pick<SpecialGroup, 'first' | 'last'>): readonly string[] =>
  Array.from({ length: Math.max(0, daysBetween(first, last)) }, (_, i) => addDays(first, i));

// --- from the API to the draft

export function weekDraftOf(week: readonly WeeklyPeriod[]): readonly DayDraft[] {
  return WEEKDAYS.map((day) => {
    const periods = week
      .filter(({ startDay }) => startDay === day)
      .sort(byStart)
      .map(draftOf);
    return { open: periods.length > 0, periods };
  });
}

/** Days in a row with the same hours and name become one row. */
export function groupsOf(days: readonly SpecialDay[]): readonly SpecialGroup[] {
  const groups: SpecialGroup[] = [];
  for (const { date, periods, label } of [...days].sort((a, b) => (a.date < b.date ? -1 : 1))) {
    const next = { periods: [...periods].sort(byStart).map(draftOf), label: label ?? '' };
    const before = groups.at(-1);
    if (
      before !== undefined &&
      addDays(before.last, 1) === date &&
      before.label === next.label &&
      sameHours(before.periods, next.periods)
    ) {
      groups[groups.length - 1] = { ...before, last: date };
    } else {
      groups.push({ first: date, last: date, ...next });
    }
  }
  return groups;
}

export const toDraft = (view: StoreHoursView): HoursDraft => ({
  own: view.week !== null,
  week: weekDraftOf(view.week ?? view.marketWeek),
  special: groupsOf(view.specialDays),
});

export const sameHours = (a: readonly PeriodDraft[], b: readonly PeriodDraft[]): boolean => {
  const text = (periods: readonly PeriodDraft[]) =>
    [...periods]
      .map(({ start, end }) => `${start}-${end}`)
      .sort()
      .join();
  return text(a) === text(b);
};

export const sameDay = (a: DayDraft, b: DayDraft): boolean =>
  a.open === b.open && (!a.open || sameHours(a.periods, b.periods));

/** The same days written as few rows as possible, so that two ways to enter them compare equal. */
export const tidyGroups = (groups: readonly SpecialGroup[]): readonly SpecialGroup[] =>
  groupsOf(specialDaysOf(groups));

const specialDaysOf = (groups: readonly SpecialGroup[]): readonly SpecialDay[] =>
  groups.flatMap((group) =>
    datesOf(group).map((date) => ({
      date,
      periods: read(group.periods),
      label: group.label.trim() === '' ? null : group.label.trim(),
    })),
  );

export const countDays = (groups: readonly SpecialGroup[]): number =>
  groups.reduce((sum, group) => sum + daysBetween(group.first, group.last), 0);

// --- the checks

/** Missing times and hours of one day that run into each other. */
export function dayProblem(periods: readonly PeriodDraft[]): PeriodProblem | null {
  const sorted = read(periods);
  if (sorted.length < periods.length) return { code: 'incomplete' };
  const clash = sorted.some((one, i) => {
    const next = sorted[i + 1];
    return next !== undefined && one.startMinute + one.lengthMinutes > next.startMinute;
  });
  return clash ? { code: 'overlap-same-day' } : null;
}

/** By weekday: what keeps the week from being saved, the night from Sunday to Monday too. */
export function weekProblems(week: readonly DayDraft[]): ReadonlyMap<number, PeriodProblem> {
  const problems = new Map<number, PeriodProblem>();
  const all: { readonly day: number; readonly from: number; readonly to: number }[] = [];
  WEEKDAYS.forEach((day) => {
    const { open, periods } = week[day - 1]!;
    if (!open) return;
    const own = dayProblem(periods);
    if (own !== null) problems.set(day, own);
    for (const { startMinute, lengthMinutes } of read(periods)) {
      const from = (day - 1) * DAY + startMinute;
      all.push({ day, from, to: from + lengthMinutes });
    }
  });
  all.forEach((next, i) => {
    const before = all[i === 0 ? all.length - 1 : i - 1]!;
    if (before.day === next.day || problems.has(next.day)) return;
    const end = i === 0 ? before.to - WEEK : before.to;
    if (end > next.from) {
      problems.set(next.day, {
        code: 'overlap-next-day',
        day: next.day,
        other: before.day,
        at: clockOf(end),
      });
    }
  });
  return problems;
}

/** The hours of one date: its special day, otherwise the week's. */
export function hoursOn(
  date: string,
  week: readonly DayDraft[],
  special: readonly SpecialGroup[],
): { readonly periods: readonly PeriodDraft[]; readonly label: string } {
  const own = special.find(({ first, last }) => first <= date && date <= last);
  if (own !== undefined) return own;
  const day = week[weekdayOf(date) - 1]!;
  return { periods: day.open ? day.periods : [], label: '' };
}

/** A special day whose hours run into the day before it, or whose own run into the day after. */
export function neighbourProblem(
  group: SpecialGroup,
  week: readonly DayDraft[],
  special: readonly SpecialGroup[],
): { readonly side: 'before' | 'after'; readonly at: string } | null {
  for (const date of [addDays(group.first, -1), ...datesOf(group)]) {
    const ends = read(hoursOn(date, week, special).periods).map(
      ({ startMinute, lengthMinutes }) => startMinute + lengthMinutes - DAY,
    );
    const next = read(hoursOn(addDays(date, 1), week, special).periods)[0];
    const end = Math.max(0, ...ends);
    if (next !== undefined && end > next.startMinute) {
      return { side: date < group.first ? 'before' : 'after', at: clockOf(end) };
    }
  }
  return null;
}

/** The week in force: the store's own, or the Market's. */
export const weekInForce = (draft: HoursDraft, view: StoreHoursView): readonly DayDraft[] =>
  draft.own ? draft.week : weekDraftOf(view.marketWeek);

// --- from the draft to the API

export interface HoursBody {
  readonly week: readonly WeeklyPeriod[] | null;
  readonly specialDays: readonly SpecialDay[];
}

export const toBody = (draft: HoursDraft): HoursBody => ({
  week: draft.own
    ? WEEKDAYS.flatMap((day) => {
        const { open, periods } = draft.week[day - 1]!;
        return open ? read(periods).map((period) => ({ startDay: day, ...period })) : [];
      })
    : null,
  specialDays: specialDaysOf(draft.special),
});

/** A refusal of the API, put back on the row it is about. */
export interface ServerProblem {
  readonly at: { readonly day: number } | { readonly first: string } | 'week' | 'special' | 'page';
  readonly code: string;
}

export function serverProblems(
  fields: readonly { readonly path: string; readonly code: string }[],
  body: HoursBody,
  special: readonly SpecialGroup[],
): readonly ServerProblem[] {
  const seen = new Set<string>();
  return fields.flatMap(({ path, code }) => {
    const [root, index] = path.split('.');
    const n = index === undefined ? NaN : Number(index);
    let at: ServerProblem['at'] = 'page';
    if (root === 'week') {
      const day = body.week?.[n]?.startDay;
      at = day === undefined ? 'week' : { day };
    } else if (root === 'specialDays') {
      const date = body.specialDays[n]?.date;
      const group = special.find(
        ({ first, last }) => date !== undefined && first <= date && date <= last,
      );
      at = group === undefined ? 'special' : { first: group.first };
    }
    // A range of days repeats the same problem once a day.
    const key = `${JSON.stringify(at)} ${code}`;
    if (seen.has(key)) return [];
    seen.add(key);
    return [{ at, code }];
  });
}
