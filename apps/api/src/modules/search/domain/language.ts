/** The shape of a buyer's language code (`fa`, `zh-Hans`), as catalog's public reads check it. */
const LANGUAGE = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8}){0,3}$/;

/**
 * Whether a request's `language` can be asked for. A language the Market has no texts in is not an
 * error: every name then falls back to the Market's default on its own.
 */
export const isLanguageCode = (value: unknown): value is string =>
  typeof value === 'string' && LANGUAGE.test(value);
