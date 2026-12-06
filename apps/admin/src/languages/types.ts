// Answers of the admin languages routes (apps/api languages module, ADR-0057; language module
// build phase 3). The list needs `languages.language.view`; add and remove need the protected
// `languages.language.manage`. The coverage numbers and the publish gate come with later phases.

export const LANGUAGES_VIEW_PERMISSION = 'languages.language.view';
export const LANGUAGES_MANAGE_PERMISSION = 'languages.language.manage';
export const LANGUAGES_PATH = 'languages/admin/languages';
export const COVERAGE_PATH = 'languages/admin/translations/coverage';
/** Start a staff preview of a Draft or Published language on the buyer site (phase 8). */
export const PREVIEW_PATH = 'languages/admin/preview';

/** The answer of a started preview: the buyer-site address (one-time token in it) and its end. */
export interface StartedPreview {
  readonly url: string;
  readonly expiresAt: string;
}

/** A language a staff preview can show: an added Draft or Published one, never the default. */
export const canPreview = (language: MarketLanguage): boolean =>
  !language.isDefault && (language.state === 'draft' || language.state === 'published');
export const LANGUAGES_HREF = '/settings/languages';

export type LanguageState = 'draft' | 'published' | 'turned-off';
export type LanguageDirection = 'ltr' | 'rtl';

export interface MarketLanguage {
  readonly code: string;
  readonly nativeName: string | null;
  readonly englishName: string | null;
  readonly direction: LanguageDirection | null;
  readonly state: LanguageState;
  readonly isDefault: boolean;
  readonly version: number;
  readonly everPublished: boolean;
  readonly addedAt: string | null;
  readonly updatedAt: string | null;
}

export interface AddableLanguage {
  readonly code: string;
  readonly nativeName: string;
  readonly englishName: string;
  readonly direction: LanguageDirection;
}

export interface MarketLanguages {
  readonly defaultLanguage: string;
  readonly languages: readonly MarketLanguage[];
  readonly addable: readonly AddableLanguage[];
}

export interface LanguageChange {
  readonly language: MarketLanguage | null;
}

export interface LanguageHistoryEntry {
  readonly id: string;
  readonly language: string;
  readonly version: number;
  readonly fromState: LanguageState | null;
  readonly toState: LanguageState | 'removed';
  readonly reason: string | null;
  readonly changedAt: string;
}

export interface LanguageHistory {
  readonly entries: readonly LanguageHistoryEntry[];
}

export const languagePath = (code: string) => `${LANGUAGES_PATH}/${code}`;
export const languageHref = (code: string) => `${LANGUAGES_HREF}/${code}`;

/** The English name of a language for headings; the code when the registry gives none. */
export function languageTitle(language: MarketLanguage): string {
  const english = language.englishName ?? language.code;
  return language.nativeName === null || language.nativeName === english
    ? english
    : `${english} · ${language.nativeName}`;
}

/**
 * The checks of the publish gate, in the order of the design (section 5.2). Their progress comes
 * with the translation store (phase 5) and the gate itself with phase 10; until then every check
 * reads "Not done", and the server refuses a publish (fail closed).
 */
export const GATE_CHECKS = [
  'site-text',
  'emails',
  'fixed-lists',
  'claim-words',
  'legal-pages',
  'native-reviewer',
] as const;
export type GateCheck = (typeof GATE_CHECKS)[number];

/** How much of a language's site text and emails is Reviewed (the translation store, phase 5). */
export interface LanguageCoverage {
  readonly language: string;
  /** Active keys. */
  readonly total: number;
  readonly counts: Readonly<Record<string, number>>;
  /** Whole percent of the active keys that are Reviewed. */
  readonly percent: number;
}

export interface TranslationCoverage {
  readonly languages: readonly LanguageCoverage[];
}
