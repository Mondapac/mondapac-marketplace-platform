// The panels' one way to write dates and numbers (docs/design/panel-languages.md), under the names
// the files of this panel use. The locale is the page's (`useLocale()`, `getLocale()`).
export { dateFormat, numberFormat } from '@mondapac/ui/format';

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
