// The languages the buyer site knows how to show: the name a buyer reads in the Language card and the
// writing direction. Names and directions come from the platform's one registry (ADR-0068 decision 2,
// `@mondapac/ui/languages`, generated from the API's list); which languages a Market publishes comes
// from the API (./catalogue-source.ts). Only the text a buyer reads after a Turn off is kept here.
import { platformLanguage, PLATFORM_LANGUAGES } from '@mondapac/ui/languages';

export interface SiteLanguage {
  /** The language's name in itself plus its English name, so a reader finds theirs. */
  readonly label: string;
  readonly direction: 'ltr' | 'rtl';
  /** The English name, for the notice a buyer reads in English after the language is turned off. */
  readonly englishName: string;
  /** "<Language> is no longer available." in the language itself: the notice's second line. */
  readonly withdrawn: string | null;
}

/**
 * The notice's second line. A person writes it: a language without one shows the English line alone
 * (FE-20261225-language-withdrawn-lines).
 */
const WITHDRAWN: Readonly<Record<string, string>> = {
  fa: 'فارسی دیگر در دسترس نیست.',
  ar: 'العربية لم تعد متاحة.',
};

const labelOf = (native: string, english: string): string => {
  if (native === english) return native;
  // "简体中文 (Chinese, Simplified)": an English name with brackets of its own takes a comma.
  return `${native} (${english.replace(/ \((.+)\)$/u, ', $1')})`;
};

export const SITE_LANGUAGES: Readonly<Record<string, SiteLanguage>> = Object.freeze(
  Object.fromEntries(
    PLATFORM_LANGUAGES.map(({ code, nativeName, englishName, direction }) => [
      code,
      {
        label: labelOf(nativeName, englishName),
        direction,
        englishName,
        withdrawn: WITHDRAWN[code] ?? null,
      },
    ]),
  ),
);

/** The label of a language code in the Language card; an unknown code shows as itself. */
export function languageLabel(code: string): string {
  return siteLanguage(code)?.label ?? code;
}

/** The direction the registry gives a language, or null for a code it does not list. */
export function registryDirection(code: string): 'ltr' | 'rtl' | null {
  return platformLanguage(code)?.direction ?? null;
}

/** The registry entry of a language code, or null for a code it does not list. */
export function siteLanguage(code: string): SiteLanguage | null {
  return Object.hasOwn(SITE_LANGUAGES, code) ? SITE_LANGUAGES[code]! : null;
}
