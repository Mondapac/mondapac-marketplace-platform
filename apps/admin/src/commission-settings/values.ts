import { useLocale, useTranslations } from 'next-intl';
import { percentInput, percentOf } from '../tax/rates.ts';
import type { CommissionField, CommissionFieldName, CommissionValue } from './types.ts';

const isPercent = (name: CommissionFieldName): boolean => name !== 'months';

/** A number of a setting as the text of its input: a percentage ("7.5") or a count of months. */
export const inputText = (name: CommissionFieldName, value: number): string =>
  isPercent(name) ? percentInput(value) : String(value);

/**
 * What a person typed as the number the API takes, or null when it is not one of the field's: a
 * percentage with at most two decimals (comma or point), or whole months.
 */
export function typedValue({ name, min, max }: CommissionField, text: string): number | null {
  const clean = text.trim().replace(',', '.');
  if (!(isPercent(name) ? /^\d{1,3}(\.\d{1,2})?$/ : /^\d{1,2}$/).test(clean)) return null;
  const value = isPercent(name) ? Math.round(Number(clean) * 100) : Number(clean);
  return value >= min && value <= max ? value : null;
}

/** The values in words, the same on the page, in the dialogs and in the history. */
export function useCommissionWords() {
  const t = useTranslations('commission-settings');
  const locale = useLocale();
  const numberText = (name: CommissionFieldName, value: number): string =>
    isPercent(name) ? percentOf(value, locale) : t('months', { count: value });
  return {
    numberText,
    /** "15%", or "50% off the rate, not below 3%, 12 months". */
    valueText: (value: CommissionValue): string => {
      if (value === null) return t('no-lower');
      if (value.rateBps !== undefined) return percentOf(value.rateBps, locale);
      const { reductionBps = 0, floorBps = 0, months = 0 } = value;
      return t('exclusive-value', {
        off: percentOf(reductionBps, locale),
        floor: percentOf(floorBps, locale),
        months: t('months', { count: months }),
      });
    },
  };
}
