import { pageLanguageOf, type PageLanguage } from '../domain/page-language';

/** The description of the optional `language` of every request of a visitor that sends a mail. */
export const PAGE_LANGUAGE_DESCRIPTION =
  'The language of the page the visitor asks from: the mail is written in it when the Market ' +
  "publishes it and the mail is translated; absent means the Market's default language. The " +
  "language kept on an account is never used here, so the answer and the mail don't tell of one";

/**
 * Splits a request body into the page's `language` and the rest, which its route checks as before. A
 * body that is no object is left to the route's own check.
 */
export function splitPageLanguage(
  body: unknown,
):
  | { readonly ok: true; readonly rest: unknown; readonly language: PageLanguage | null }
  | { readonly ok: false; readonly fields: readonly { path: string; code: string }[] } {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return { ok: true, rest: body, language: null };
  }
  if (!Object.hasOwn(body, 'language')) return { ok: true, rest: body, language: null };
  const { language: given, ...rest } = body as Record<string, unknown>;
  const language = pageLanguageOf(given);
  return language === null
    ? { ok: false, fields: [{ path: 'language', code: 'invalid' }] }
    : { ok: true, rest, language };
}
