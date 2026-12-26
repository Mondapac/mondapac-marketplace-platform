import type { TaxCategoryFieldLabels } from '@mondapac/ui';
import { useTranslations } from 'next-intl';

/** The texts of the tax category field of the product form. */
export function useTaxFieldLabels(): TaxCategoryFieldLabels {
  const t = useTranslations('catalog.productForm.tax-field');
  return {
    label: t('label'),
    placeholder: t('placeholder'),
    help: t('help'),
    fromCategory: (value) => t('from-category', { value }),
    empty: (value) => t('empty', { value }),
    differs: (value) => t('differs', { value }),
    differsKept: (value) => t('differs-kept', { value }),
    mustChoose: t('must-choose'),
    useDefault: (value) => t('use-default', { value }),
    reason: {
      label: t('reason'),
      help: t('reason-help'),
      requiredHelp: t('reason-help-required'),
      counter: (n, max) => t('reason-counter', { n, max }),
      short: t('reason-short'),
      long: t('reason-long'),
      optional: t('reason-optional'),
    },
  };
}
