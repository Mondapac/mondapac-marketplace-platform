/**
 * The one tag rule of ADR-0057 (decisions 3 and 4): a text is keyed everywhere by the bare
 * language code (`en`, `fa`, `ar`); a region tag (`en-AU`) is built only to format money,
 * numbers and dates with `Intl`, and is never a storage key. Pure functions, no I/O.
 */

/** A bare language code as a text key: two or three lowercase letters (`en`, `fa`, `ar`). */
export const LANGUAGE_CODE_PATTERN = /^[a-z]{2,3}$/;

/** Whether `value` is a bare language code (`en`), not a region tag (`en-AU`). */
export function isLanguageCode(value: string): boolean {
  return LANGUAGE_CODE_PATTERN.test(value);
}

/** The language part of a tag, lowercased: `en-AU` -> `en`, `fa` -> `fa`. */
export function languageOf(tag: string): string {
  const dash = tag.indexOf('-');
  return (dash === -1 ? tag : tag.slice(0, dash)).toLowerCase();
}

/**
 * The text for the `requested` language, else the Market's default language, else null
 * (ADR-0057 decision 4). `requested` may be a region tag a client sends (`en-AU`): its language
 * part is tried after the exact tag. Never "the first key in sorted order", never a blank text:
 * a key holding an empty or whitespace-only string counts as missing.
 */
export function pickText(
  texts: Readonly<Record<string, unknown>> | null | undefined,
  requested: string,
  marketDefault: string,
): string | null {
  if (texts === null || texts === undefined) return null;
  for (const key of [requested, languageOf(requested), marketDefault]) {
    if (!Object.hasOwn(texts, key)) continue;
    const text = texts[key];
    if (typeof text === 'string' && text.trim() !== '') return text;
  }
  return null;
}

/**
 * The tag to format with `Intl` (money, numbers, dates): the language with the Market's
 * country as region (`en` + `AU` -> `en-AU`). A pair `Intl` does not accept gives the bare
 * language, so formatting never throws because of it.
 */
export function intlLocale(language: string, country: string): string {
  try {
    return Intl.getCanonicalLocales(`${languageOf(language)}-${country}`)[0] ?? language;
  } catch {
    return language;
  }
}
