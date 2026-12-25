import { dateFormat, listFormat } from '../format/index.ts';

// The hours and weekdays a discount runs in (marketing plan PR 2.2), for the forms and pages of both
// panels: what the fields hold as typed, what is wrong with it, the body the API takes and the rule
// in words. Plain functions, so a server component can call them.

/** ISO weekdays, Monday 1 to Sunday 7. */
export const ISO_WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const;

/** The rule as the promotions API answers it. */
export interface WeeklyHours {
  readonly weekdays: readonly number[];
  /** `HH:mm`; both null for the whole day. */
  readonly from: string | null;
  /** `00:00` is the end of the day; earlier than `from`, the hours run past midnight. */
  readonly until: string | null;
  /** Whose clock it is (IANA). */
  readonly timeZone: string;
}

export interface WeeklyHoursForm {
  readonly limited: boolean;
  readonly weekdays: readonly number[];
  readonly from: string;
  readonly until: string;
}

export const NO_WEEKLY_HOURS: WeeklyHoursForm = {
  limited: false,
  weekdays: ISO_WEEKDAYS,
  from: '',
  until: '',
};

export const weeklyHoursForm = (saved: WeeklyHours | null): WeeklyHoursForm =>
  saved === null
    ? NO_WEEKLY_HOURS
    : {
        limited: true,
        weekdays: saved.weekdays,
        from: saved.from ?? '',
        until: saved.until ?? '',
      };

export const WEEKLY_HOURS_PROBLEMS = [
  'weekdays',
  'from',
  'until',
  'same-time',
  'always',
  'value',
] as const;
export type WeeklyHoursProblem = (typeof WEEKLY_HOURS_PROBLEMS)[number];

/** What is wrong with the fields, or null. */
export function weeklyHoursProblem(form: WeeklyHoursForm): WeeklyHoursProblem | null {
  if (!form.limited) return null;
  if (form.weekdays.length === 0) return 'weekdays';
  if ((form.from === '') !== (form.until === '')) return form.from === '' ? 'from' : 'until';
  // Midnight to midnight is the whole day, like no times.
  const wholeDay = form.from === '' || (form.from === '00:00' && form.until === '00:00');
  if (wholeDay) return form.weekdays.length === ISO_WEEKDAYS.length ? 'always' : null;
  return form.from === form.until ? 'same-time' : null;
}

/** The problem an answer of the API names: the path under `hours`, and its code. */
export function weeklyHoursProblemOf(path: string, code: string): WeeklyHoursProblem {
  const field = path.split('.').at(-1);
  const found = [code, field].map((text) => WEEKLY_HOURS_PROBLEMS.find((one) => one === text));
  return found[0] ?? found[1] ?? 'value';
}

/** The body the API takes; null removes the hours (an edit must say so). */
export const weeklyHoursBody = (
  form: WeeklyHoursForm,
): Pick<WeeklyHours, 'weekdays' | 'from' | 'until'> | null =>
  form.limited
    ? {
        weekdays: ISO_WEEKDAYS.filter((day) => form.weekdays.includes(day)),
        from: form.from === '' ? null : form.from,
        until: form.until === '' ? null : form.until,
      }
    : null;

/** Monday 1 January 2024: a week to read names and times from. */
const inWeek = (day: number, minutes = 0) => new Date(Date.UTC(2024, 0, day, 0, minutes));

export const weekdayName = (day: number, locale: string, style: 'long' | 'short'): string =>
  dateFormat(locale, { weekday: style, timeZone: 'UTC' }).format(inWeek(day));

const clock = (text: string, locale: string): string => {
  const [hour = 0, minute = 0] = text.split(':').map(Number);
  return dateFormat(locale, {
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'UTC',
  }).format(inWeek(1, hour * 60 + minute));
};

/** The sentence of {@link weeklyHoursText}, in parts. */
export interface WeeklyHoursWords {
  readonly everyDay: string;
  readonly allDay: string;
  readonly toMidnight: (from: string) => string;
  readonly between: (from: string, until: string) => string;
  readonly nextDay: (from: string, until: string) => string;
  readonly whole: (days: string, times: string, zone: string) => string;
}

export const ENGLISH_WEEKLY_HOURS_WORDS: WeeklyHoursWords = {
  everyDay: 'Every day',
  allDay: 'all day',
  toMidnight: (from) => `${from} to midnight`,
  between: (from, until) => `${from} to ${until}`,
  nextDay: (from, until) => `${from} to ${until} the next day`,
  whole: (days, times, zone) => `${days}, ${times} (${zone} time)`,
};

/** "Tue and Fri, 6:00 pm to 9:00 pm (Australia/Brisbane time)". */
export function weeklyHoursText(
  hours: WeeklyHours,
  locale: string,
  words: WeeklyHoursWords = ENGLISH_WEEKLY_HOURS_WORDS,
): string {
  const days =
    hours.weekdays.length === ISO_WEEKDAYS.length
      ? words.everyDay
      : listFormat(locale, { type: 'conjunction' }).format(
          hours.weekdays.map((day) => weekdayName(day, locale, 'short')),
        );
  return words.whole(days, timesText(hours, locale, words), hours.timeZone);
}

function timesText({ from, until }: WeeklyHours, locale: string, words: WeeklyHoursWords): string {
  if (from === null || until === null) return words.allDay;
  const start = clock(from, locale);
  if (until === '00:00') return words.toMidnight(start);
  return (until < from ? words.nextDay : words.between)(start, clock(until, locale));
}
