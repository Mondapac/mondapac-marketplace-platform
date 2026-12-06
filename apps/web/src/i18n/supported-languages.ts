// The buyer site's one list of the languages it knows how to show: the name a buyer reads in the
// Language card and the writing direction. It mirrors the API's supported-language registry
// (apps/api/src/modules/languages/domain/supported-languages.ts, ADR-0057 decision 2), which is the
// source: the site reads the Market's published list from the API and uses this table only for
// presentation, so adding a Market language never needs an edit here unless it is a new language.
// Build phase 8 replaces the table with the registry details the API sends.

export interface SiteLanguage {
  /** The language's name in itself plus its English name, so a reader finds theirs. */
  readonly label: string;
  readonly direction: 'ltr' | 'rtl';
  /** The English name, for the notice a buyer reads in English after the language is turned off. */
  readonly englishName: string;
  /** "<Language> is no longer available." in the language itself: the notice's second line. */
  readonly withdrawn: string | null;
}

export const SITE_LANGUAGES: Readonly<Record<string, SiteLanguage>> = Object.freeze({
  en: { label: 'English', direction: 'ltr', englishName: 'English', withdrawn: null },
  fa: {
    label: 'فارسی (Persian)',
    direction: 'rtl',
    englishName: 'Persian',
    withdrawn: 'فارسی دیگر در دسترس نیست.',
  },
  ar: {
    label: 'العربية (Arabic)',
    direction: 'rtl',
    englishName: 'Arabic',
    withdrawn: 'العربية لم تعد متاحة.',
  },
});

/** The label of a language code in the Language card; an unknown code shows as itself. */
export function languageLabel(code: string): string {
  return Object.hasOwn(SITE_LANGUAGES, code) ? SITE_LANGUAGES[code]!.label : code;
}

/** The direction the registry gives a language, or null for a code it does not list. */
export function registryDirection(code: string): 'ltr' | 'rtl' | null {
  return Object.hasOwn(SITE_LANGUAGES, code) ? SITE_LANGUAGES[code]!.direction : null;
}

/** The registry entry of a language code, or null for a code it does not list. */
export function siteLanguage(code: string): SiteLanguage | null {
  return Object.hasOwn(SITE_LANGUAGES, code) ? SITE_LANGUAGES[code]! : null;
}
