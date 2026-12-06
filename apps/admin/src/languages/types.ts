// Answers of the admin languages routes (apps/api languages module, ADR-0057; language module
// build phase 3). The list needs `languages.language.view`; add and remove need the protected
// `languages.language.manage`; publish also a two-step code. The publish gate is phase 10.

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

/** The checks of the publish gate, in the order of the design (section 5.2; build phase 10). */
export const GATE_CHECKS = [
  'site-text',
  'buyer-emails',
  'fixed-lists',
  'claim-words',
  'legal-pages',
  'native-review',
] as const;
export type GateCheck = (typeof GATE_CHECKS)[number];

/** The legal pages a translated site carries; each needs a lawyer's sign-off (design D4). */
export const LEGAL_PAGES = ['terms', 'privacy', 'cookies'] as const;
export type LegalPage = (typeof LEGAL_PAGES)[number];

export type LegalPageStatus =
  'signed' | 'english-missing' | 'not-signed' | 'english-changed' | 'translation-changed';

export interface LegalSignOff {
  readonly id: string;
  readonly lawyerName: string;
  /** ISO date on the lawyer's approval. */
  readonly signedOn: string;
  readonly createdAt: string;
  readonly fileSize: number;
}

/** `GET languages/admin/languages/:language/gate`: the six checks, asked again at publish. */
export interface LanguageGate {
  readonly language: string;
  readonly state: LanguageState;
  readonly version: number;
  readonly ready: boolean;
  readonly checksLeft: number;
  readonly checks: readonly {
    readonly id: GateCheck;
    readonly done: boolean;
    readonly progress: { readonly done: number; readonly total: number } | null;
  }[];
  readonly fixedLists:
    | readonly { readonly list: string; readonly total: number; readonly translated: number }[]
    | null;
  readonly legalPages: readonly {
    readonly page: LegalPage;
    readonly status: LegalPageStatus;
    /** The newest sign-off, even one a later change voided. */
    readonly signOff: LegalSignOff | null;
  }[];
  readonly nativeReview: { readonly signedAt: string; readonly byYou: boolean } | null;
}

/** Signs the native reviewer's check (`languages.translation.approve`). */
export const TRANSLATION_APPROVE_PERMISSION = 'languages.translation.approve';
export const gatePath = (code: string) => `${languagePath(code)}/gate`;
export const legalSignOffsPath = (code: string) => `${languagePath(code)}/legal-sign-offs`;
export const legalSignOffFilePath = (code: string, id: string) =>
  `${legalSignOffsPath(code)}/${id}/file`;
export const nativeReviewPath = (code: string) => `${languagePath(code)}/native-review`;
/** How many buyers keep the language (the Turn off impact line; manage key). */
export const turnOffImpactPath = (code: string) => `${languagePath(code)}/turn-off-impact`;
/** The approval file: a PDF of at most 5 MiB (the API checks again). */
export const MAX_SIGN_OFF_FILE_BYTES = 5 * 1024 * 1024;
/** The Translations list of one language, where its texts are written and reviewed. */
export const translationsHref = (code: string) =>
  `/content/translations?language=${encodeURIComponent(code)}`;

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
