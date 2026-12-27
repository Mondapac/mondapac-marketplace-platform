import { useLocale, useTranslations } from 'next-intl';
import { numberFormat } from '../shared/intl.ts';
import { formatMinor } from '../wallet/money.ts';
import type { LimitUnit } from './types.ts';

/** An amount in the words of its unit: "$500.00", "12 months", "80%". */
export function useLimitText(currency: string): (amount: string, unit: LimitUnit) => string {
  const t = useTranslations('limits.unit');
  const locale = useLocale();
  return (amount, unit) => {
    if (unit === 'money') return formatMinor(amount, currency, locale);
    const value = Number(amount);
    if (unit === 'bps') {
      return numberFormat(locale, { style: 'percent', maximumFractionDigits: 2 }).format(
        value / 10_000,
      );
    }
    return t(unit, { count: value });
  };
}
