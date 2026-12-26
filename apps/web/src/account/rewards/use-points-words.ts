'use client';

import { useLocale, useTranslations } from 'next-intl';
import { formatMoney } from '../../format/money.ts';
import { isolate } from '../../i18n/bidi.ts';
import { languageTag } from '../../i18n/locale.ts';
import type { Benefit, MyPoints, PointsReward } from './points-api.ts';

/**
 * The words of the points on the Rewards page. Every number comes from the API's answer. `creditWaits`:
 * checkout does not take store credit yet, which a reward of credit then says.
 */
export function usePointsWords(creditWaits = false) {
  const t = useTranslations('account.points');
  const rewards = useTranslations('account.rewards');
  const locale = useLocale();
  const tag = languageTag(locale);
  const planOf = (names: Readonly<Record<string, string>>): string =>
    names[tag] ?? names[tag.split('-')[0] ?? tag] ?? names.en ?? Object.values(names)[0]!;

  /** "A$5.00 off", "Free delivery", "A$5.00 of store credit" or "Gold for 1 month". */
  const titleOf = (benefit: Benefit): string => {
    switch (benefit.kind) {
      case 'coupon':
        return t('coupon', { amount: formatMoney(benefit.amount, locale) });
      case 'free-delivery':
        return rewards('free-delivery');
      case 'credit':
        return t('credit', { amount: formatMoney(benefit.amount, locale) });
      case 'plan':
        return benefit.plan === null
          ? t('some-plan', { months: benefit.months })
          : t('plan', { plan: isolate(planOf(benefit.plan), locale), months: benefit.months });
    }
  };
  /** The same inside a sentence: "Get free delivery". */
  const inTextOf = (benefit: Benefit): string =>
    benefit.kind === 'free-delivery' ? t('free-delivery') : titleOf(benefit);
  /** The conditions of the reward itself, one by one. */
  const termsOf = (benefit: Benefit): readonly string[] => {
    if (benefit.kind === 'credit') return creditWaits ? [rewards('credit-not-yet')] : [];
    if (benefit.kind === 'plan') return [t('plan-after')];
    const { minSpend, days } = benefit;
    return [
      ...(minSpend.amount === 0
        ? []
        : [rewards('orders-over', { amount: formatMoney(minSpend, locale) })]),
      ...(benefit.kind === 'free-delivery' ? [rewards('one-delivery')] : []),
      t('within', { days }),
    ];
  };
  const limitsOf = ({ perMonth, perYear }: PointsReward): readonly string[] => [
    ...(perMonth === null ? [] : [t('per-month', { count: perMonth })]),
    ...(perYear === null ? [] : [t('per-year', { count: perYear })]),
  ];
  return {
    t,
    locale,
    /** The setting's name for the points; plainly "Points" without one. */
    nameOf: ({ name }: Pick<MyPoints, 'name'>): string =>
      name === null ? t('points') : isolate(name, locale),
    titleOf,
    inTextOf,
    termsOf,
    limitsOf,
  };
}
