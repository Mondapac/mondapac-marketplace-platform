'use client';

import { SearchSelect, type SearchSelectOption } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useMemo } from 'react';
import { activityName } from './activity-name.ts';
import { Pair } from './step-layout.tsx';
import { MAX_EXTRA_ACTIVITIES, type ActivityChoices } from './types.ts';

/** The chosen activities: one main one and up to nine more. */
export interface ChosenActivities {
  readonly main: string | null;
  readonly extras: readonly string[];
}

/**
 * What the store sells: one main business activity and up to nine more (BUG-012 step 2). It is a
 * request: approving the application applies it, and the reviewer may set another. Both pickers
 * search the list in the browser (the Market holds a short list).
 */
export function ActivityFields({
  choices,
  chosen,
  onChange,
  problems,
}: {
  readonly choices: ActivityChoices;
  readonly chosen: ChosenActivities;
  readonly onChange: (next: ChosenActivities) => void;
  /** Field path (as the API names it) to a message key. */
  readonly problems: Readonly<Record<string, string>>;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const { items, defaultLocale } = choices;
  const options = useMemo<SearchSelectOption[]>(
    () =>
      items
        .map((choice) => ({
          value: choice.id,
          label: activityName(choice, locale, defaultLocale),
        }))
        .sort((a, b) => a.label.localeCompare(b.label, locale)),
    [items, locale, defaultLocale],
  );
  const optionOf = (id: string): SearchSelectOption =>
    options.find((option) => option.value === id) ?? { value: id, label: id };
  const labels = {
    search: t('sellers.activity.labels.search'),
    noResults: t('sellers.activity.labels.no-results'),
    empty: t('sellers.activity.labels.no-other'),
    loading: t('sellers.activity.labels.loading'),
    retry: t('sellers.activity.labels.retry'),
    remove: (name: string) => t('sellers.activity.labels.remove', { name }),
    limitReached: (max: number) => t('sellers.activity.labels.limit-reached', { max }),
    none: t('sellers.activity.labels.none'),
  };
  const mainError = problems['mainActivityId'];
  const extrasError = Object.entries(problems).find(([path]) =>
    path.startsWith('extraActivityIds'),
  )?.[1];

  if (options.length === 0) {
    return <p className="text-sm text-fg-muted">{t('sellers.activity.none-available')}</p>;
  }
  return (
    <Pair>
      <SearchSelect
        name="mainActivityId"
        label={t('sellers.activity.main.label')}
        placeholder={t('sellers.activity.main.placeholder')}
        help={t('sellers.activity.main.help')}
        error={mainError === undefined ? undefined : t(mainError)}
        options={options}
        value={chosen.main === null ? null : optionOf(chosen.main)}
        alwaysSearch
        labels={labels}
        onChange={(next) =>
          onChange({
            main: next === null ? null : next.value,
            // The main activity is never also an extra.
            extras: chosen.extras.filter((id) => id !== next?.value),
          })
        }
      />
      <SearchSelect
        multiple
        name="extraActivityIds"
        label={t('sellers.activity.extra.label')}
        placeholder={t('sellers.activity.extra.placeholder')}
        help={t('sellers.activity.extra.help', { max: MAX_EXTRA_ACTIVITIES })}
        error={extrasError === undefined ? undefined : t(extrasError)}
        options={options.filter((option) => option.value !== chosen.main)}
        value={chosen.extras.map(optionOf)}
        max={MAX_EXTRA_ACTIVITIES}
        alwaysSearch
        labels={labels}
        onChange={(next) => onChange({ ...chosen, extras: next.map((option) => option.value) })}
      />
    </Pair>
  );
}
