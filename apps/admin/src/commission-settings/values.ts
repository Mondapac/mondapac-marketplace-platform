import { useLocale, useTranslations } from 'next-intl';
import { percentInput, percentOf } from '../tax/rates.ts';
import { isPayoutSetting, usePayoutWords } from './payout-numbers.tsx';
import type {
  CommissionField,
  CommissionFieldName,
  CommissionSettingCode,
  CommissionValue,
} from './types.ts';

/** Counted in whole months or days; every other number is a percentage. */
export const isWhole = (name: CommissionFieldName): boolean =>
  name === 'months' || name === 'leadDays';

/** A number of a setting as the text of its input: a percentage ("7.5") or a whole count. */
export const inputText = (name: CommissionFieldName, value: number): string =>
  isWhole(name) ? String(value) : percentInput(value);

/**
 * What a person typed as the number the API takes, or null when it is not one of the field's: a
 * percentage with at most two decimals (comma or point), or a whole
 * count of months or days.
 */
export function typedValue({ name, min, max }: CommissionField, text: string): number | null {
  const clean = text.trim().replace(',', '.');
  if (!(isWhole(name) ? /^\d{1,2}$/ : /^\d{1,3}(\.\d{1,2})?$/).test(clean)) return null;
  const value = isWhole(name) ? Number(clean) : Math.round(Number(clean) * 100);
  return value >= min && value <= max ? value : null;
}

/** The values in words, the same on the page, in the dialogs and in the history. */
export function useCommissionWords(currency: string) {
  const t = useTranslations('commission-settings');
  const locale = useLocale();
  const payoutText = usePayoutWords(currency);
  const numberText = (name: CommissionFieldName, value: number): string => {
    if (name === 'leadDays') return t('days', { count: value });
    return name === 'months' ? t('months', { count: value }) : percentOf(value, locale);
  };
  return {
    numberText,
    /** "15%", "50% off the rate, not below 3%, 12 months", or "3 days before the bank's date". */
    valueText: (setting: CommissionSettingCode, value: CommissionValue): string => {
      if (value === null) return t('no-lower');
      if (isPayoutSetting(setting)) return payoutText(setting, value.number ?? 0);
      if (value.rateBps !== undefined) return percentOf(value.rateBps, locale);
      if (value.leadDays !== undefined) {
        return t('lead-days-value', { days: t('days', { count: value.leadDays }) });
      }
      const { reductionBps = 0, floorBps = 0, months = 0 } = value;
      return t('exclusive-value', {
        off: percentOf(reductionBps, locale),
        floor: percentOf(floorBps, locale),
        months: t('months', { count: months }),
      });
    },
  };
}
