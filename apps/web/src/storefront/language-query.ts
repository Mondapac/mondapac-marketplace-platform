import { DEFAULT_LOCALE } from '../i18n/locale.ts';

/**
 * The query a page read adds to ask for the Reviewed translations of its texts (`?language=fa`).
 * The default language and anything that is not a language code ask for the texts as written.
 */
export const languageQuery = (language: string): string =>
  language !== DEFAULT_LOCALE && /^[a-z]{2,3}$/u.test(language)
    ? `?language=${encodeURIComponent(language)}`
    : '';
