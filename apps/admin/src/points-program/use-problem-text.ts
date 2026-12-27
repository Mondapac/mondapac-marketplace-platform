'use client';

import { useLocale, useTranslations } from 'next-intl';
import { exampleAmount, formatMinor } from '../wallet/money.ts';
import { percentOf } from '../promotions-settings/form.ts';
import type { PointsProgram } from './types.ts';

/** The words of each problem; any other code of the API reads "Check this value." */
const KNOWN = [
  'rate',
  'amount',
  'order',
  'life',
  'points',
  'days',
  'months',
  'times',
  'deliveries',
  'choose',
  'too-few',
  'below-amount',
  'unavailable',
  'return-too-high',
  'held-points-too-high',
  'notice',
  'too-soon',
  'too-far',
  'format',
  'month-start',
  'month-cap',
  'month-budget',
  'below-cap',
  'above-cap',
  'way-points',
  'way-times',
  'way-shops',
] as const;

/** A problem in words, by the last part of its path and its code. */
export function useProblemText({ currency, limits, noticeDays }: PointsProgram) {
  const t = useTranslations('points-program.error');
  const locale = useLocale();
  return (path: string, code: string, least = ''): string => {
    const field = path.split('.').at(-1) ?? '';
    if (field === 'amountMinor' && code === 'too-much') {
      return t('reward-too-much', { most: formatMinor(limits.maxRewardMinor, currency, locale) });
    }
    const known = KNOWN.find((one) => one === code);
    return known === undefined
      ? t('value')
      : t(known, {
          example: exampleAmount(currency),
          least,
          days: noticeDays,
          percent: percentOf(limits.maxReturnBps),
        });
  };
}
