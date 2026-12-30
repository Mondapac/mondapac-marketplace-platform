'use client';

import {
  COUNTRY_OPTIONS,
  countryName,
  humanCode,
  humanField,
  type CountryOption,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { isEnglish } from './intl.ts';

// Words for what the API names by a code: a field, an action, a status, a country. Each hook gives
// the panel's text of `code-words` (or `countries`); a code without one is spelled out in English,
// so a new code of the API is readable before it has a text (docs/design/panel-languages.md).

/** `holdDaysCarrier` and `same_day` as a message key: `hold-days-carrier`, `same-day`. */
export const wordKey = (code: string): string =>
  code
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replaceAll('_', '-')
    .toLowerCase();

/**
 * A key that can be looked up; anything else a value may hold is not a code. A text from outside
 * could be `constructor`, which every object has.
 */
const KEY = /^(?!constructor$)[a-z][a-z0-9-]*$/;

/** The name of a field of a setting, a request or an audit row. */
export function useFieldWords(): (field: string) => string {
  const t = useTranslations('code-words.field');
  return useCallback(
    (field: string) => {
      const key = wordKey(field);
      return KEY.test(key) && t.has(key as 'status') ? t(key as 'status') : humanField(field);
    },
    [t],
  );
}

/** A code as the API writes one, never a typed "PICKUP" or "Live". */
const CODE = /^[a-z][a-z0-9]*(?:[-_][a-z0-9]+)*$/;

/** The word of a code that is the value of a field ("customers-only"); undefined when it has none. */
export function useValueWords(): (value: string) => string | undefined {
  const t = useTranslations('code-words.value');
  return useCallback(
    (value: string) => {
      const key = wordKey(value);
      const isCode = CODE.test(value) && KEY.test(key);
      return isCode && t.has(key as 'active') ? t(key as 'active') : undefined;
    },
    [t],
  );
}

/** The status word a courier sent ("OUT_FOR_DELIVERY"); an unknown one as it was sent. */
export function useCourierStatus(): (status: string) => string {
  const t = useTranslations('code-words.courier-status');
  return useCallback(
    (status: string) => {
      const key = wordKey(status.trim());
      return KEY.test(key) && t.has(key as 'delivered') ? t(key as 'delivered') : status;
    },
    [t],
  );
}

/** An allergen or a group of them, by its code. */
export function useAllergenWords(): (code: string) => string {
  const t = useTranslations('code-words.allergen');
  return useCallback(
    (code: string) =>
      KEY.test(code) && t.has(code as 'milk') ? t(code as 'milk') : humanCode(code),
    [t],
  );
}

/** A certificate type by its code, where the API sends no name. It says nothing about a claim. */
export function useCertificateTypeWords(): (code: string) => string {
  const t = useTranslations('code-words.certificate-type');
  return useCallback(
    (code: string) =>
      KEY.test(code) && t.has(code as 'halal') ? t(code as 'halal') : humanCode(code),
    [t],
  );
}

const never = () => () => undefined;

/**
 * The countries in the page's language, in the order of their names, and the name for a code. The
 * names are texts of the panel, never `Intl.DisplayNames` (packages/ui/src/data/countries.ts). The page the server renders, and its first
 * paint, keep the source's order: Node and a browser may sort a language differently.
 */
export function useCountries(): {
  readonly options: readonly CountryOption[];
  readonly nameOf: (code: string) => string;
} {
  const t = useTranslations('countries');
  const locale = useLocale();
  const hydrated = useSyncExternalStore(
    never,
    () => true,
    () => false,
  );
  return useMemo(() => {
    const nameOf = (code: string) => {
      const key = code.toUpperCase() as 'AU';
      return /^[A-Z]{2}$/.test(key) && t.has(key) ? t(key) : countryName(code);
    };
    if (isEnglish(locale)) return { options: COUNTRY_OPTIONS, nameOf };
    const options = COUNTRY_OPTIONS.map(({ value, label }) => ({
      value,
      label: nameOf(value),
      keywords: label,
    }));
    if (hydrated) {
      const { compare } = new Intl.Collator(locale);
      options.sort((a, b) => compare(a.label, b.label));
    }
    return { options, nameOf };
  }, [t, locale, hydrated]);
}
