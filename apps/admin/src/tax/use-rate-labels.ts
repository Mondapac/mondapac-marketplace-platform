import { useTranslations } from 'next-intl';
import { useTaxCategoryOptions, type TaxCategory } from '../shared/tax-category-options.ts';
import type { RateRow } from './rates.ts';

/** The name of a rate: the tax category as the Market file names it, or one of the three others. */
export function useRateLabels(categories: readonly TaxCategory[]): (row: RateRow) => string {
  const t = useTranslations('tax.rate');
  const names = new Map(useTaxCategoryOptions(categories).map((o) => [o.value, o.label]));
  return (row) => (row.kind === 'category' ? (names.get(row.code) ?? row.code) : t(row.kind));
}
