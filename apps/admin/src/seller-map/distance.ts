import { useLocale } from 'next-intl';
import { useCallback } from 'react';
import { numberFormat } from '../shared/intl.ts';
import type { Distances } from './types.ts';

/** From here a decimal says nothing any more. */
const WHOLE_FROM = 20;
const UNIT = { km: 'kilometer', mi: 'mile' } as const;

export const distanceText = (value: number, unit: Distances['unit'], locale: string): string =>
  numberFormat(locale, {
    style: 'unit',
    unit: UNIT[unit],
    unitDisplay: 'short',
    maximumFractionDigits: value < WHOLE_FROM ? 1 : 0,
  }).format(value);

/** A distance in the Market's unit, as the reader's locale writes it. */
export function useDistance(): (value: number, unit: Distances['unit']) => string {
  const locale = useLocale();
  return useCallback((value, unit) => distanceText(value, unit, locale), [locale]);
}
