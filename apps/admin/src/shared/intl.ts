// The panels' one way to write dates and numbers (docs/design/panel-languages.md), under the names
// the files of this panel use. The locale is the page's (`useLocale()`, `getLocale()`).
import { directionOf, isolate, listFormat, phrase } from '@mondapac/ui/format';

import { numberFormat } from '@mondapac/ui/format';

export { dateFormat, numberFormat, relativeTimeFormat } from '@mondapac/ui/format';

/** A whole number kept as digits (points), written for the locale. */
export const digitsText = (digits: string, locale: string): string =>
  numberFormat(locale, {}).format(BigInt(digits));

export const isEnglish = (locale: string): boolean => new Intl.Locale(locale).language === 'en';

const LANGUAGE_NAMES = new Map<string, Intl.DisplayNames>();

/** The name of a language in the page's language ("Japanese"); the code itself when it has none. */
export function languageName(code: string, locale: string): string {
  let names = LANGUAGE_NAMES.get(locale);
  if (names === undefined) {
    names = new Intl.DisplayNames([locale], { type: 'language' });
    LANGUAGE_NAMES.set(locale, names);
  }
  try {
    return names.of(code) ?? code;
  } catch {
    return code;
  }
}

/**
 * A language of the platform or the Market as a reader of `locale` knows it: the registry's own
 * English name in an English panel, else the name in the page's language.
 */
export const languageLabel = (
  language: { readonly code: string; readonly englishName?: string | null | undefined },
  locale: string,
): string =>
  isEnglish(locale)
    ? (language.englishName ?? languageName(language.code, locale))
    : languageName(language.code, locale);

/**
 * Names in one line: "a, b, c" in English, the page language's own list elsewhere ("a, b und c").
 * Each name keeps its own direction on a right-to-left page.
 */
export const listText = (items: readonly string[], locale: string): string =>
  listFormat(locale, { type: isEnglish(locale) ? 'unit' : 'conjunction' }).format(
    items.map((item) => isolate(item, locale)),
  );

/** Names in one line with the language's own "and", in English too: "a, b and c". */
export const andText = (items: readonly string[], locale: string): string =>
  listFormat(locale, { type: 'conjunction' }).format(items.map((item) => isolate(item, locale)));

/**
 * A label as it reads inside a sentence: English writes it in lower case. Other languages keep it
 * as translated (German writes its nouns with a capital).
 */
export const midSentence = (label: string, locale: string): string =>
  isEnglish(locale) ? label.toLowerCase() : label;

/** As `midSentence`, for a text whose first letter alone changes ("Courier changed"). */
export const midSentenceStart = (text: string, locale: string): string =>
  isEnglish(locale) ? text.charAt(0).toLowerCase() + text.slice(1) : text;

/**
 * Short facts of one line ("a · b"), or a path with ' › ': each part keeps its own direction. A
 * comma is written as the language writes it ("،").
 */
export const partsText = (items: readonly string[], locale: string, sign = ' · '): string => {
  if (directionOf(locale) === 'ltr') return items.join(sign);
  const parts = items.map((item) => isolate(item, locale)).join(sign.replace(',', '،'));
  // One island in the page's direction, so that the parts keep their order inside a sentence too.
  return items.length > 1 ? phrase(parts, locale) : parts;
};

/** A country's name in the page's language (`AU` is "Australia"); an unknown code stays a code. */
export function countryName(code: string, locale: string): string {
  try {
    return new Intl.DisplayNames([locale], { type: 'region' }).of(code) ?? code;
  } catch {
    return code;
  }
}
