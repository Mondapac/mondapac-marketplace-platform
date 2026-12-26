'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useActivityName } from './activity-name.ts';
import { textIn } from './conditions.ts';
import type { ActivityOption, DiffEntry, TypeContent } from './types.ts';
import { languageName, listText } from '../../shared/intl.ts';

type Shown = string | boolean | null;

/**
 * The lines of a type revision's difference in words: the API names a requirement, a choice, a
 * check and an activity by key or id. The published revision knows the names of what it holds; a
 * new requirement is named by the lines of its own titles.
 */
export function useDiffWords(
  diff: readonly DiffEntry[],
  content: TypeContent | undefined,
  activities: readonly ActivityOption[] | null,
): {
  /** Undefined for a path that is not one of a type's conditions or wording. */
  readonly label: (path: string) => string | undefined;
  readonly value: (path: string, value: Shown) => Shown;
} {
  const t = useTranslations('certificates.types.conditions');
  const td = useTranslations('certificates.types.detail');
  const pageLocale = useLocale();
  const activityName = useActivityName(activities);
  const published = (key: string) => content?.requirements?.find((entry) => entry.key === key);

  /** The texts of the lines under one path, by language: the new one, else the one before. */
  const textsAt = (prefix: string): Record<string, string> =>
    Object.fromEntries(
      diff.flatMap((entry) => {
        const text = entry.after ?? entry.before;
        return entry.path.startsWith(prefix) && typeof text === 'string'
          ? [[entry.path.slice(prefix.length), text]]
          : [];
      }),
    );
  const requirement = (key: string): string => {
    const held = published(key);
    const titles = Object.fromEntries(
      Object.entries(held?.locales ?? {}).map(([locale, text]) => [locale, text.title]),
    );
    return textIn({ ...textsAt(`requirements.${key}.title.`), ...titles }, pageLocale) ?? key;
  };
  const choice = (key: string, choiceKey: string): string => {
    const held = published(key)?.choices?.find((entry) => entry.key === choiceKey)?.labels ?? {};
    const labels = { ...textsAt(`requirements.${key}.choices.${choiceKey}.`), ...held };
    return textIn(labels, pageLocale) ?? choiceKey;
  };
  const check = (key: string): string =>
    content?.reviewChecks?.find((entry) => entry.key === key)?.text ?? key;
  const list = (value: Shown, name: (key: string) => string): Shown =>
    typeof value === 'string' ? listText(value.split(', ').map(name), pageLocale) : value;

  const label = (path: string): string | undefined => {
    const [head = '', key = '', part = '', ...rest] = path.split('.');
    const locale = languageName(path.slice(head.length + 1), pageLocale);
    switch (head) {
      case 'names':
        return td('locale-name-in', { locale });
      case 'descriptions':
        return td('locale-description-in', { locale });
      case 'terms':
        return td('locale-terms-in', { locale });
      case 'locales':
        return td('locale', { locale });
      case 'guides':
        return t('change.guide', { locale });
      case 'requirements': {
        const name = requirement(key);
        if (part === '') return t('change.requirement', { name });
        if (part === 'required') return t('change.requirement-required', { name });
        if (part === 'choice-order') return t('change.requirement-choice-order', { name });
        if (part === 'choices')
          return t('change.requirement-choice', {
            name,
            choice: choice(key, rest[0] ?? ''),
            locale: languageName(rest[1] ?? '', pageLocale),
          });
        return part === 'title' || part === 'help'
          ? t(`change.requirement-${part}`, {
              name,
              locale: languageName(rest[0] ?? '', pageLocale),
            })
          : undefined;
      }
      case 'requirement-order':
        return t('change.requirement-order');
      case 'eligibleActivities':
        return key === ''
          ? t('change.activities')
          : t('change.activity', { name: activityName(key) });
      case 'maxValidityMonths':
        return t('change.max-validity');
      case 'minDaysLeft':
        return t('change.min-days');
      case 'reminderDays':
        return t('change.reminders');
      case 'reviewChecks':
        return t('change.check');
      case 'review-check-order':
        return t('change.check-order');
      default:
        return undefined;
    }
  };

  const value = (path: string, shown: Shown): Shown => {
    const [head = '', key = '', part = ''] = path.split('.');
    if (head === 'requirements') {
      if (part === '' && typeof shown === 'string')
        return t.has(`kind.${shown}` as never) ? t(`kind.${shown}` as never) : shown;
      if (part === 'required' && typeof shown === 'boolean')
        return t(shown ? 'required' : 'optional-answer');
      if (part === 'choice-order') return list(shown, (each) => choice(key, each));
    }
    if (path === 'requirement-order') return list(shown, requirement);
    if (path === 'review-check-order') return list(shown, check);
    if (path === 'eligibleActivities')
      return t(shown === 'all' ? 'everyone' : 'change.listed-only');
    if (head === 'eligibleActivities') return t(shown === true ? 'change.can' : 'change.cannot');
    if (shown === null && (head === 'maxValidityMonths' || head === 'minDaysLeft'))
      return t('change.no-limit');
    if (shown === null && head === 'reminderDays') return t('change.market-days');
    return shown;
  };
  return { label, value };
}
