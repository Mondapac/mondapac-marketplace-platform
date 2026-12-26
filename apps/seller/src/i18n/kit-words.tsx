'use client';

import {
  KitWordsProvider,
  type KitWords,
  type WeeklyHoursCopy,
  type WeeklyHoursWords,
} from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useMemo, type ReactNode } from 'react';

/** The kit's own few words ("On", "Loading…") in the panel's language. */
export function PanelKitWords({ children }: { readonly children: ReactNode }) {
  const t = useTranslations('panel.words');
  const words = useMemo<KitWords>(
    () => ({
      on: t('on'),
      off: t('off'),
      loading: t('loading'),
      unsaved: t('unsaved'),
      scrollTabs: { left: t('scroll-left'), right: t('scroll-right') },
      change: { good: t('better'), bad: t('worse'), neutral: t('neutral') },
      noFigure: t('no-figure'),
      select: {
        search: t('select.search'),
        noResults: t('select.no-results'),
        loading: t('loading'),
        retry: t('select.retry'),
        remove: (name) => t('select.remove', { name }),
        limitReached: (max) => t('select.limit-reached', { max }),
        none: t('select.none'),
      },
    }),
    [t],
  );
  return <KitWordsProvider words={words}>{children}</KitWordsProvider>;
}

/** The sentence of a discount's or campaign's days and hours, for `weeklyHoursText`. */
export function useWeeklyHoursWords(): WeeklyHoursWords {
  const t = useTranslations('panel.hours');
  return {
    everyDay: t('every-day'),
    allDay: t('all-day'),
    toMidnight: (from) => t('to-midnight', { from }),
    between: (from, until) => t('between', { from, until }),
    nextDay: (from, until) => t('next-day', { from, until }),
    whole: (days, times, zone) => t('whole', { days, times, zone }),
  };
}

/** The words of `WeeklyHoursFields` in the discount form. */
export function useWeeklyHoursCopy(): WeeklyHoursCopy {
  const t = useTranslations('discounts.form.hours-fields');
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
