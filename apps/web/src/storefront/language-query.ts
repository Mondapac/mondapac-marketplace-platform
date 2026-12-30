import { DEFAULT_LOCALE, languageTag } from '../i18n/locale.ts';

/**
 * The language code an API read asks for, or null for the default language and anything that is
 * not a language code. `locale` is a code (`fa`) or the request's locale, which carries Intl
 * extensions (`fa-u-ca-gregory-nu-latn`, `intlLocale` in src/i18n/locale.ts); they are left out.
 */
export const languageCodeOf = (locale: string): string | null => {
  const tag = languageTag(locale);
  return tag !== DEFAULT_LOCALE && /^[a-z]{2,3}$/u.test(tag) ? tag : null;
};

/**
 * The query a page read adds to ask for the Reviewed translations of its texts (`?language=fa`).
 * The default language and anything that is not a language code ask for the texts as written.
 */
export const languageQuery = (language: string): string => {
  const code = languageCodeOf(language);
  return code === null ? '' : `?language=${code}`;
};

/**
 * The path of the product page's read, with the buyer's language for the attribute names and values.
 * The proxy's existence check asks the same path (./miss.ts), so both share one kept answer.
 */
export const productDetailPath = (id: string, language: string = DEFAULT_LOCALE): string =>
  `search/product-detail/${encodeURIComponent(id.toLowerCase())}${languageQuery(language)}`;

/**
 * The path of the live category tree in the buyer's language: the API falls back to English name
 * by name, and answers English for a language the Market does not offer. The path is the key of
 * every cache a tree read goes through, so two languages never share an answer.
 */
export const categoriesPath = (language: string = DEFAULT_LOCALE): string => {
  const code = languageCodeOf(language);
  return code === null ? 'catalog/categories' : `catalog/categories?locale=${code}`;
};
