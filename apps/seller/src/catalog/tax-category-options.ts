import { useTranslations } from 'next-intl';
import { readable } from './format.ts';
import type { TaxCategory } from './types.ts';

/**
 * The tax category select options: each category is named by the message its `labelKey` points
 * at (the Market configuration decides the key); a category whose key has no
 * message, falls back to its code shown as words.
 */
export function useTaxCategoryOptions(
  categories: readonly TaxCategory[],
): { value: string; label: string }[] {
  const t = useTranslations();
  return categories.map(({ code, labelKey }) => ({
    value: code,
    // The Market configuration names the text.
    // messages: catalog.tax
    label: t.has(labelKey) ? t(labelKey) : readable(code),
  }));
}

/** The name of a tax category by its code alone, for an answer that carries no `labelKey`. */
export function useTaxCodeLabel(): (code: string) => string {
  const t = useTranslations('catalog.tax');
  return (code) => {
    // The Market files name the message of `gst_free` `gst-free`.
    const key = code.replaceAll('_', '-');
    return t.has(key) ? t(key) : readable(code);
  };
}
