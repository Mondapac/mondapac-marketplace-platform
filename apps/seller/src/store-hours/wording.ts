import { useLocale, useTranslations } from 'next-intl';
import { dateFormat } from '../shared/intl.ts';
import {
  addDays,
  spanOf,
  WEEKDAYS,
  type DayDraft,
  type PeriodDraft,
  type PeriodProblem,
  type SpecialGroup,
} from './hours.ts';

/** A Monday: the seven dates after it give the Market language its names of the weekdays. */
const MONDAY = '2024-01-01';
const noon = (date: string) => new Date(`${date}T12:00:00Z`);

/** The words of hours and days, shared by the page, its dialogs and the preview. */
export function useHoursWords() {
  const t = useTranslations('store-hours');
  const locale = useLocale();
  const format = (options: Intl.DateTimeFormatOptions) =>
    dateFormat(locale, { ...options, timeZone: 'UTC' });
  const weekday = (day: number) =>
    format({ weekday: 'long' }).format(noon(addDays(MONDAY, day - 1)));

  /** "16:00" as the Market writes it ("4:00 pm"), so that it reads like the time fields. */
  const clock = (time: string): string =>
    time === '' // a time that is not chosen yet
      ? '…'
      : format({ hour: 'numeric', minute: '2-digit' }).format(new Date(`${MONDAY}T${time}:00Z`));

  const period = (one: PeriodDraft): string => {
    const span = spanOf(one);
    if (span === 'whole-day') {
      return one.start === '00:00'
        ? t('period.all-day')
        : t('period.day-long', { start: clock(one.start) });
    }
    return t(span === 'next-day' ? 'period.next-day' : 'period.same-day', {
      start: clock(one.start),
      end: clock(one.end),
    });
  };
  const periods = (all: readonly PeriodDraft[]): string =>
    all.length === 0 ? t('closed') : all.map(period).join(', ');

  return {
    weekdays: WEEKDAYS.map((day) => ({ day, name: weekday(day) })),
    weekday,
    clock,
    period,
    periods,
    day: (one: DayDraft): string => periods(one.open ? one.periods : []),
    /** "Sat, 20 Mar 2027". */
    date: (date: string): string =>
      format({ weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }).format(
        noon(date),
      ),
    /** "Sat, 20 Mar 2027", or "8 Feb – 9 Mar 2027" for a range. */
    range({ first, last }: Pick<SpecialGroup, 'first' | 'last'>): string {
      return first === last
        ? this.date(first)
        : format({ day: 'numeric', month: 'short', year: 'numeric' }).formatRange(
            noon(first),
            noon(last),
          );
    },
    problem: (problem: PeriodProblem): string =>
      problem.code === 'overlap-next-day'
        ? t('error.overlap-next-day', {
            day: weekday(problem.day),
            other: weekday(problem.other),
            at: clock(problem.at),
          })
        : t(`error.${problem.code}`),
  };
}

export type HoursWords = ReturnType<typeof useHoursWords>;
