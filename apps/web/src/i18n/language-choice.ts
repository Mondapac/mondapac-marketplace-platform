// The language a guest picked in the store header (translation plan 3.2, ADR-0068 decision 8): one
// cookie with a bare language code, set only when a guest chooses, for a year. It is a necessary
// cookie, named on the Cookies page. The code is input: the server reads it only when the Market
// publishes the language and an admin ticked it for the picker (./request.ts). A signed-in buyer's
// choice lives on the account instead, and saving it there clears the cookie.

export const LANGUAGE_COOKIE = 'sf-language';

const CODE = /^[a-z]{2,3}$/u;
const YEAR = 60 * 60 * 24 * 365;

/** The cookie's value as a language code, or null when it is missing or not one we wrote. */
export function languageChoiceOf(value: string | undefined): string | null {
  return value !== undefined && CODE.test(value) ? value : null;
}

/**
 * The languages the picker lists: the ones an admin ticked that are still published, the default
 * first. Empty when the picker is off or has only one language to offer: then there is no picker.
 */
export function offeredLanguages(
  header: readonly string[],
  published: readonly string[],
): readonly string[] {
  const offered = header.filter((code) => published.includes(code));
  return offered.length > 1 ? offered : [];
}

/**
 * The rows of the picker for a page in `current`: a signed-in buyer keeps a language that is not
 * ticked, so it is listed for them until they change it. Without a picker there are no rows.
 */
export function pickerRows(offered: readonly string[], current: string): readonly string[] {
  return offered.length === 0 || offered.includes(current) ? offered : [...offered, current];
}

/** The guest's language this browser keeps now, or null. */
export const keptLanguageChoice = (): string | null =>
  languageChoiceOf(
    document.cookie
      .split('; ')
      .find((entry) => entry.startsWith(`${LANGUAGE_COOKIE}=`))
      ?.slice(LANGUAGE_COOKIE.length + 1),
  );

/** Forgets the guest's language: the site reads in its default language again. */
export function forgetLanguageChoice(): void {
  document.cookie = `${LANGUAGE_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax; Secure`;
}

/**
 * Keeps a guest's language in this browser; the site's default language needs no cookie. False
 * when the browser did not keep the choice (it blocks cookies).
 */
export function saveLanguageChoice(code: string, fallback: string): boolean {
  if (code === fallback) {
    forgetLanguageChoice();
    return keptLanguageChoice() === null;
  }
  document.cookie = `${LANGUAGE_COOKIE}=${code}; Path=/; Max-Age=${YEAR}; SameSite=Lax; Secure`;
  return keptLanguageChoice() === code;
}
