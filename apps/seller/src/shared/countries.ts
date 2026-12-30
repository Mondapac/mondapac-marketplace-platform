'use client';

import { COUNTRY_OPTIONS, type CountryOption } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useMemo, useSyncExternalStore } from 'react';

const never = () => () => undefined;

/**
 * The countries as choices of a list, in the page's language and in the order of their names there.
 * The names are texts of the panel, never `Intl.DisplayNames` (packages/ui/src/data/countries.ts).
 * The page the server renders, and its first paint, keep the source's order: Node and a browser may
 * sort a language differently. The admin panel has the same in its `shared/code-words.ts`.
 */
export function useCountryOptions(): readonly CountryOption[] {
  const t = useTranslations('countries');
  const locale = useLocale();
  const hydrated = useSyncExternalStore(
    never,
    () => true,
    () => false,
  );
  return useMemo(() => {
    if (new Intl.Locale(locale).language === 'en') return COUNTRY_OPTIONS;
    const options = COUNTRY_OPTIONS.map(({ value, label }) => ({
      value,
      label: t.has(value as 'AU') ? t(value as 'AU') : label,
      keywords: label,
    }));
    if (hydrated) {
      const { compare } = new Intl.Collator(locale);
      options.sort((a, b) => compare(a.label, b.label));
    }
    return options;
  }, [t, locale, hydrated]);
}
