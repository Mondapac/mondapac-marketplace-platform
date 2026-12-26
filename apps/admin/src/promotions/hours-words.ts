import type { WeeklyHoursCopy, WeeklyHoursWords } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useMemo } from 'react';

/** The sentence of a promotion's days and hours, for `weeklyHoursText`. */
export function useWeeklyHoursWords(): WeeklyHoursWords {
  const t = useTranslations('promotions.hours');
  // One object as long as the language stays: a list's columns depend on it.
  return useMemo(
    () => ({
      everyDay: t('every-day'),
      allDay: t('all-day'),
      toMidnight: (from) => t('to-midnight', { from }),
      between: (from, until) => t('between', { from, until }),
      nextDay: (from, until) => t('next-day', { from, until }),
      whole: (days, times, zone) => t('whole', { days, times, zone }),
    }),
    [t],
  );
}

/** The words of `WeeklyHoursFields` in the promotion form. */
export function useWeeklyHoursCopy(): WeeklyHoursCopy {
  const t = useTranslations('promotions.form.hours-fields');
  return {
    limited: t('limited'),
    limitedHelp: t('limited-help'),
    days: t('days'),
    from: t('from'),
    until: t('until'),
    timesHelp: t('times-help'),
    unknownZone: t('unknown-zone'),
    zone: (zone) => t('zone', { zone }),
    moved: (saved, zone) => t('moved', { saved, zone }),
    problem: {
      weekdays: t('problem.weekdays'),
      from: t('problem.from'),
      until: t('problem.until'),
      'same-time': t('problem.same-time'),
      always: t('problem.always'),
      value: t('problem.value'),
    },
  };
}
