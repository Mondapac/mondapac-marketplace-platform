import { localizedEntry } from '../../shared/localized.ts';

/** A translator that can say whether a key exists (next-intl's `t.has`). */
interface Lookup {
  (key: never): string;
  has(key: never): boolean;
}

/**
 * The words for a code the API sends (a check, a reason, a status, an outcome). A code with no
 * words in this panel's language shows as the code itself, never as nothing.
 */
export function wordsFor(t: Lookup, group: string, code: string): string {
  if (!/^[a-z0-9-]{1,64}$/.test(code)) return code;
  const key = `certificates.review.${group}.${code}` as never;
  return t.has(key) ? t(key) : code;
}

/** The text for the panel's locale, then its language, English, then any; null without any. */
export function inLocale<T>(texts: Readonly<Record<string, T>>, locale: string): T | null {
  return localizedEntry(texts, locale)?.text ?? null;
}
