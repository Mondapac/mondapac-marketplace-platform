import { localizedEntry } from '@mondapac/ui/format';

export { localizedEntry } from '@mondapac/ui/format';

const languageOf = (tag: string): string => tag.split('-')[0] ?? tag;

/**
 * A data name in the page's language, else in English, else `own` (the name in the Market's default
 * language), else in any language. Undefined when it has no name at all.
 */
export function nameIn(
  names: Readonly<Record<string, string>>,
  pageLocale: string,
  own: string | null | undefined,
): string | undefined {
  const found = localizedEntry(names, pageLocale);
  if (found === null) return own ?? undefined;
  const language = languageOf(found.locale);
  return language === languageOf(pageLocale) || language === 'en'
    ? found.text
    : (own ?? found.text);
}
