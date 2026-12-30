/**
 * The supported-language registry (ADR-0057 decision 2): the one list, in code, of the buyer
 * languages the platform is technically ready for. An admin adds a language to a Market only from
 * this list; a language with a new script is a one-off technical change (font, direction, plural
 * forms) made here in a release. The Market's default language comes from its configuration
 * (`defaultLocale`) and need not be listed here.
 *
 * The site and the panels read the same list from `@mondapac/ui/languages`, a file generated from
 * this one (ADR-0068 decision 2). After a change here run `node scripts/generate-language-registry.mjs`;
 * `pnpm boundaries` fails while the two differ. This file imports nothing, so the script can load it.
 *
 * Adding a code widens closed lists that events and audit rows are checked against: deploy the API
 * and the worker together before an admin adds the new language (docs/modules/languages/notes.md).
 */

/** The CLDR plural categories a message may need (ICU `plural`). */
export const PLURAL_CATEGORIES = ['zero', 'one', 'two', 'few', 'many', 'other'] as const;
export type PluralCategory = (typeof PLURAL_CATEGORIES)[number];

/**
 * Where the letters of a language come from. `brand`: the site's and the panels' own fonts hold every
 * letter. `file`: a font file of the repository, loaded only on a page in that language. `device`: the
 * reader's device font (a file for thousands of signs is too heavy to send); the `htmlLang` tag makes
 * the browser pick the right shapes.
 */
export type LanguageFont =
  { readonly source: 'brand' | 'device' } | { readonly source: 'file'; readonly family: string };

export interface SupportedLanguage {
  /** Bare language code, the storage key everywhere (ADR-0057 decision 3). */
  readonly code: string;
  /** The value of the HTML `lang` attribute: the code, with the script where the code leaves it open. */
  readonly htmlLang: string;
  /** The language's name in itself, as a buyer sees it in the Language card. */
  readonly nativeName: string;
  /** The English name, as the admin panel shows it. */
  readonly englishName: string;
  readonly direction: 'ltr' | 'rtl';
  readonly font: LanguageFont;
  /** The CLDR plural categories of the language, which a translated plural must all fill. */
  readonly pluralCategories: readonly PluralCategory[];
  /** Whether Stripe's card field (Payment Element) has this locale; else it shows in English. */
  readonly stripeCardSupported: boolean;
  /**
   * Whether the shared claim-word check (`hasClaimWordIn`, shared kernel) surely reads this language's script
   * and spellings of the claim words (halal, gluten free, organic…), so a translation that adds a
   * claim is refused and one that carries a claim waits for a second person. A language whose
   * words the check does not cover cannot pass the publish gate (design 5.2, "Claim words").
   */
  readonly claimWordsCovered: boolean;
}

const language = (entry: SupportedLanguage): SupportedLanguage =>
  Object.freeze({
    ...entry,
    font: Object.freeze(entry.font),
    pluralCategories: Object.freeze([...entry.pluralCategories]),
  });

// Plural categories: CLDR plural rules (cardinal), checked against Intl.PluralRules by the spec.
// Stripe: the locales of Stripe.js Elements (docs.stripe.com/js/appendix/supported_locales, read
// 25 Dec 2026: Persian and Hindi are not listed). Filipino is `fil`, never a second entry for Tagalog
// (`tl`). Chinese is the Simplified script and Malay the Latin script of Malaysia (ADR-0068). A
// language stays `claimWordsCovered: false`, and so cannot be published, until its claim
// words are checked (docs/modules/languages/claim-words.md: two separate readings with sources and tests,
// and the security review) and its stored rows are judged again.
export const SUPPORTED_LANGUAGES: readonly SupportedLanguage[] = Object.freeze([
  language({
    code: 'en',
    htmlLang: 'en',
    nativeName: 'English',
    englishName: 'English',
    direction: 'ltr',
    font: { source: 'brand' },
    pluralCategories: ['one', 'other'],
    stripeCardSupported: true,
    claimWordsCovered: true,
  }),
  language({
    code: 'fa',
    htmlLang: 'fa',
    nativeName: 'فارسی',
    englishName: 'Persian',
    direction: 'rtl',
    font: { source: 'file', family: 'Vazirmatn' },
    pluralCategories: ['one', 'other'],
    stripeCardSupported: false,
    claimWordsCovered: true,
  }),
  language({
    code: 'ar',
    htmlLang: 'ar',
    nativeName: 'العربية',
    englishName: 'Arabic',
    direction: 'rtl',
    font: { source: 'file', family: 'Noto Sans Arabic' },
    pluralCategories: ['zero', 'one', 'two', 'few', 'many', 'other'],
    stripeCardSupported: true,
    claimWordsCovered: true,
  }),
  language({
    code: 'zh',
    htmlLang: 'zh-Hans',
    nativeName: '简体中文',
    englishName: 'Chinese (Simplified)',
    direction: 'ltr',
    font: { source: 'device' },
    pluralCategories: ['other'],
    stripeCardSupported: true,
    claimWordsCovered: true,
  }),
  language({
    code: 'hi',
    htmlLang: 'hi',
    nativeName: 'हिन्दी',
    englishName: 'Hindi',
    direction: 'ltr',
    font: { source: 'file', family: 'Noto Sans Devanagari' },
    pluralCategories: ['one', 'other'],
    stripeCardSupported: false,
    claimWordsCovered: true,
  }),
  language({
    code: 'ru',
    htmlLang: 'ru',
    nativeName: 'Русский',
    englishName: 'Russian',
    direction: 'ltr',
    font: { source: 'file', family: 'Noto Sans' },
    pluralCategories: ['one', 'few', 'many', 'other'],
    stripeCardSupported: true,
    claimWordsCovered: false,
  }),
  language({
    code: 'it',
    htmlLang: 'it',
    nativeName: 'Italiano',
    englishName: 'Italian',
    direction: 'ltr',
    font: { source: 'brand' },
    pluralCategories: ['one', 'many', 'other'],
    stripeCardSupported: true,
    claimWordsCovered: false,
  }),
  language({
    code: 'fil',
    htmlLang: 'fil',
    nativeName: 'Filipino',
    englishName: 'Filipino',
    direction: 'ltr',
    font: { source: 'brand' },
    pluralCategories: ['one', 'other'],
    stripeCardSupported: true,
    claimWordsCovered: false,
  }),
  language({
    code: 'ms',
    htmlLang: 'ms',
    nativeName: 'Bahasa Melayu',
    englishName: 'Malay',
    direction: 'ltr',
    font: { source: 'brand' },
    pluralCategories: ['other'],
    stripeCardSupported: true,
    claimWordsCovered: false,
  }),
  language({
    code: 'de',
    htmlLang: 'de',
    nativeName: 'Deutsch',
    englishName: 'German',
    direction: 'ltr',
    font: { source: 'brand' },
    pluralCategories: ['one', 'other'],
    stripeCardSupported: true,
    claimWordsCovered: false,
  }),
  language({
    code: 'el',
    htmlLang: 'el',
    nativeName: 'Ελληνικά',
    englishName: 'Greek',
    direction: 'ltr',
    font: { source: 'file', family: 'Noto Sans' },
    pluralCategories: ['one', 'other'],
    stripeCardSupported: true,
    claimWordsCovered: false,
  }),
  language({
    code: 'ko',
    htmlLang: 'ko',
    nativeName: '한국어',
    englishName: 'Korean',
    direction: 'ltr',
    font: { source: 'device' },
    pluralCategories: ['other'],
    stripeCardSupported: true,
    claimWordsCovered: false,
  }),
  language({
    code: 'ja',
    htmlLang: 'ja',
    nativeName: '日本語',
    englishName: 'Japanese',
    direction: 'ltr',
    font: { source: 'device' },
    pluralCategories: ['other'],
    stripeCardSupported: true,
    claimWordsCovered: false,
  }),
]);

/** Every code of the registry, for enums (events, audit, OpenAPI). */
export const SUPPORTED_LANGUAGE_CODES = [
  'en',
  'fa',
  'ar',
  'zh',
  'hi',
  'ru',
  'it',
  'fil',
  'ms',
  'de',
  'el',
  'ko',
  'ja',
] as const;
export type SupportedLanguageCode = (typeof SUPPORTED_LANGUAGE_CODES)[number];

/** The registry entry of a code, or null when the platform is not ready for it. */
export function supportedLanguage(code: unknown): SupportedLanguage | null {
  if (typeof code !== 'string') return null;
  return SUPPORTED_LANGUAGES.find((entry) => entry.code === code) ?? null;
}
