// Which language a request is served in (ADR-0002; buyer i18n base). The site is English for
// everyone until a Market publishes another language; a language is chosen only in the signed-in
// buyer's profile. No URL prefix, no switcher, no Accept-Language: guests and crawlers get English.
// ADR-0068 decision 8 amends this for guests: a picker in the store header, off by default, comes in
// its own change. Until then guests get English; crawlers and addresses stay as they are after it.

import { platformLanguage } from '@mondapac/ui/languages';
import { registryDirection } from './supported-languages.ts';

export const DEFAULT_LOCALE = 'en';

/**
 * The request's language: the profile's, when it is a published one; English otherwise. The
 * published list is the Market's (`readPublishedLocales`, ./catalogue-source.ts).
 */
export function resolveLocale(
  profileLocale: string | null | undefined,
  published: readonly string[] = [DEFAULT_LOCALE],
): string {
  if (typeof profileLocale !== 'string') return DEFAULT_LOCALE;
  let canonical: string;
  try {
    canonical = Intl.getCanonicalLocales(profileLocale.trim())[0] ?? '';
  } catch {
    return DEFAULT_LOCALE;
  }
  return published.includes(canonical) ? canonical : DEFAULT_LOCALE;
}

/**
 * Scripts that read right to left, for runtimes without `Intl.Locale.getTextInfo`: the languages
 * the site lists (supported-languages.ts) plus the other right-to-left scripts a Market may add.
 */
const OTHER_RTL_LANGUAGES: ReadonlySet<string> = new Set([
  'he',
  'ur',
  'ps',
  'sd',
  'ug',
  'yi',
  'dv',
  'ckb',
]);

type WithTextInfo = Intl.Locale & {
  getTextInfo?: () => { direction: 'ltr' | 'rtl' };
  textInfo?: { direction: 'ltr' | 'rtl' };
};

/** The writing direction of a language. */
export function directionOf(locale: string): 'ltr' | 'rtl' {
  try {
    const tag = new Intl.Locale(locale) as WithTextInfo;
    const info = tag.getTextInfo?.() ?? tag.textInfo;
    if (info) return info.direction;
    const listed = registryDirection(tag.language);
    if (listed !== null) return listed;
    return OTHER_RTL_LANGUAGES.has(tag.language) ? 'rtl' : 'ltr';
  } catch {
    return 'ltr';
  }
}

/** The language tag without Unicode extensions: what `lang` and the catalogue name carry. */
export function languageTag(locale: string): string {
  return locale.replace(/-u-.*$/i, '');
}

/**
 * The value of an HTML `lang` attribute: the registry's own (`zh-Hans` for `zh`, so a browser and a
 * screen reader take the Simplified shapes and voice), else the bare tag.
 */
export function htmlLang(locale: string): string {
  const tag = languageTag(locale);
  return platformLanguage(tag)?.htmlLang ?? tag;
}

/**
 * A name as it stands inside a sentence: lower case, except in German, which writes every noun with a
 * capital ("enthält Milch").
 */
export function lowerInSentence(text: string, locale: string): string {
  const tag = languageTag(locale);
  return new Intl.Locale(tag).language === 'de' ? text : text.toLocaleLowerCase(tag);
}

/**
 * The query of the page's language: nothing for the default, `locale=fa` otherwise. The site's
 * locale carries a Unicode extension (`fa-u-ca-gregory-nu-latn`, ./request.ts); the API
 * is asked with the bare language tag.
 */
export function localeParam(locale: string): string {
  const tag = languageTag(locale);
  return tag !== DEFAULT_LOCALE && /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/u.test(tag)
    ? `locale=${encodeURIComponent(tag)}`
    : '';
}

/**
 * The locale to hand to Intl: the language's own wording and order, but Latin digits and the
 * Gregorian calendar in every language (owner decision).
 * The request's locale is this tag plus the Market's region ({@link requestLocale}), so next-intl's
 * own number and plural formatting follows the same rule; `lang`, the catalogue and fonts use
 * `languageTag`. Dates and clock times go through {@link dateLocale}.
 */
export function intlLocale(locale: string): string {
  try {
    return new Intl.Locale(languageTag(locale), {
      numberingSystem: 'latn',
      calendar: 'gregory',
    }).toString();
  } catch {
    return `${DEFAULT_LOCALE}-u-ca-gregory-nu-latn`;
  }
}

/** The Market's region as a locale carries it: the Unicode extension `rg` ("rg-auzzzz"). */
const REGION = /-u-(?:.*-)?rg-([a-z]{2})zzzz(?:-|$)/iu;

/**
 * The locale of a request: {@link intlLocale} with the Market's region (an ISO 3166-1 alpha-2 code)
 * beside it, not in the language: "en" stays "en" for the texts, the API and money ("A$8"), while
 * {@link dateLocale} reads the region for dates. The page and the browser get the same tag, so both
 * write the same date.
 */
export function requestLocale(locale: string, region?: string): string {
  const tag = intlLocale(locale);
  return region !== undefined && /^[A-Z]{2}$/iu.test(region)
    ? `${tag}-rg-${region.toLowerCase()}zzzz`
    : tag;
}

/**
 * The locale to write dates and clock times in: the language as the Market's region writes it
 * ("25 Dec 2026", "2:30 pm" in Australia; plain "en" is American, "Dec 25, 2026"). A locale that
 * names its own region keeps it; one without a Market's region is the language's own.
 */
export function dateLocale(locale: string): string {
  const region = REGION.exec(locale)?.[1];
  const tag = new Intl.Locale(intlLocale(locale));
  return region === undefined || tag.region !== undefined
    ? tag.toString()
    : new Intl.Locale(tag, { region: region.toUpperCase() }).toString();
}

/**
 * The key of a keyboard event with the arrows read in the page's direction: ArrowRight always
 * means "next" in a row of tabs, which is the left arrow when the page reads right to left.
 */
export function arrowInReadingOrder(event: {
  readonly key: string;
  readonly currentTarget: EventTarget;
}): string {
  const target = event.currentTarget;
  const rtl =
    target instanceof Element &&
    (getComputedStyle(target).direction === 'rtl' ||
      target.closest('[dir]')?.getAttribute('dir') === 'rtl');
  if (!rtl || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return event.key;
  return event.key === 'ArrowLeft' ? 'ArrowRight' : 'ArrowLeft';
}
