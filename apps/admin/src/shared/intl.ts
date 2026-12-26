// The panels' one way to write dates and numbers (docs/design/panel-languages.md), under the names
// the files of this panel use. The locale is the page's (`useLocale()`, `getLocale()`).
import { isolate, listFormat } from '@mondapac/ui/format';

export { dateFormat, numberFormat, relativeTimeFormat } from '@mondapac/ui/format';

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

const isEnglish = (locale: string): boolean => new Intl.Locale(locale).language === 'en';

/**
 * Names in one line: "a, b, c" in English, the page language's own list elsewhere ("a, b und c").
 * Each name keeps its own direction on a right-to-left page.
 */
export const listText = (items: readonly string[], locale: string): string =>
  listFormat(locale, { type: isEnglish(locale) ? 'unit' : 'conjunction' }).format(
    items.map((item) => isolate(item, locale)),
  );

/**
 * A label as it reads inside a sentence: English writes it in lower case. Other languages keep it
 * as translated (German writes its nouns with a capital).
 */
export const midSentence = (label: string, locale: string): string =>
  isEnglish(locale) ? label.toLowerCase() : label;

/** As `midSentence`, for a text whose first letter alone changes ("Courier changed"). */
export const midSentenceStart = (text: string, locale: string): string =>
  isEnglish(locale) ? text.charAt(0).toLowerCase() + text.slice(1) : text;
