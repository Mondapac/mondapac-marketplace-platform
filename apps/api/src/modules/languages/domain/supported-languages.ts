/**
 * The supported-language registry (ADR-0057 decision 2): the one list, in code, of the buyer
 * languages the platform is technically ready for. An admin adds a language to a Market only from
 * this list; a language with a new script is a one-off technical change (font, direction, plural
 * forms) made here in a release. The Market's default language comes from its configuration
 * (`defaultLocale`) and need not be listed here.
 */

/** The CLDR plural categories a message may need (ICU `plural`). */
export const PLURAL_CATEGORIES = ['zero', 'one', 'two', 'few', 'many', 'other'] as const;
export type PluralCategory = (typeof PLURAL_CATEGORIES)[number];

export interface SupportedLanguage {
  /** Bare language code, the storage key everywhere (ADR-0057 decision 3). */
  readonly code: string;
  /** The language's name in itself, as a buyer sees it in the Language card. */
  readonly nativeName: string;
  /** The English name, as the admin panel shows it. */
  readonly englishName: string;
  readonly direction: 'ltr' | 'rtl';
  /** The font family the buyer site uses for it (build phase 2 ships the files). */
  readonly font: string;
  /** The CLDR plural categories of the language, which a translated plural must all fill. */
  readonly pluralCategories: readonly PluralCategory[];
  /** Whether Stripe's card field (Payment Element) has this locale; else it shows in English. */
  readonly stripeCardSupported: boolean;
  /**
   * Whether the shared claim-word check (`hasClaimWord`, shared kernel) reads this language's script
   * and spellings of the claim words (halal, gluten free, organic…), so a translation that adds a
   * claim is refused and one that carries a claim waits for a second person. A language whose
   * words the check does not cover cannot pass the publish gate (design 5.2, "Claim words").
   */
  readonly claimWordsCovered: boolean;
}

// Plural categories: CLDR plural rules (cardinal). Stripe: the locales of Stripe.js Elements
// (Arabic is listed, Persian is not).
export const SUPPORTED_LANGUAGES: readonly SupportedLanguage[] = Object.freeze([
  Object.freeze({
    code: 'en',
    nativeName: 'English',
    englishName: 'English',
    direction: 'ltr',
    font: 'Inter',
    pluralCategories: Object.freeze(['one', 'other'] as const),
    stripeCardSupported: true,
    claimWordsCovered: true,
  }),
  Object.freeze({
    code: 'fa',
    nativeName: 'فارسی',
    englishName: 'Persian',
    direction: 'rtl',
    font: 'Vazirmatn',
    pluralCategories: Object.freeze(['one', 'other'] as const),
    stripeCardSupported: false,
    claimWordsCovered: true,
  }),
  Object.freeze({
    code: 'ar',
    nativeName: 'العربية',
    englishName: 'Arabic',
    direction: 'rtl',
    font: 'Noto Sans Arabic',
    pluralCategories: Object.freeze(['zero', 'one', 'two', 'few', 'many', 'other'] as const),
    stripeCardSupported: true,
    claimWordsCovered: true,
  }),
] satisfies SupportedLanguage[]);

/** Every code of the registry, for enums (events, audit, OpenAPI). */
export const SUPPORTED_LANGUAGE_CODES = ['en', 'fa', 'ar'] as const;
export type SupportedLanguageCode = (typeof SUPPORTED_LANGUAGE_CODES)[number];

/** The registry entry of a code, or null when the platform is not ready for it. */
export function supportedLanguage(code: unknown): SupportedLanguage | null {
  if (typeof code !== 'string') return null;
  return SUPPORTED_LANGUAGES.find((entry) => entry.code === code) ?? null;
}
