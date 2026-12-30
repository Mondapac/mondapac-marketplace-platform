import { languageLabel, partsText } from '../shared/intl.ts';
// Answers of the admin languages routes (apps/api languages module, ADR-0057; language module
// build phase 3). The list needs `languages.language.view`; add and remove need the protected
// `languages.language.manage`; publish also a two-step code. The publish gate is phase 10.

export const LANGUAGES_VIEW_PERMISSION = 'languages.language.view';
export const LANGUAGES_MANAGE_PERMISSION = 'languages.language.manage';
export const LANGUAGES_PATH = 'languages/admin/languages';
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

/** The name of a language for headings, with its own name when that differs. */
export function languageTitle(language: MarketLanguage, locale: string): string {
  const name = languageLabel(language, locale);
  return language.nativeName === null || language.nativeName === name
    ? name
    : partsText([name, language.nativeName], locale);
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

/** The legal pages of the site, English in every language; a lawyer signs them together (ADR-0068). */
export const LEGAL_PAGES = ['terms', 'privacy', 'cookies', 'seller-terms'] as const;
export type LegalPage = (typeof LEGAL_PAGES)[number];

export type LegalPageStatus =
  | 'signed'
  | 'english-missing'
  | 'not-signed'
  | 'english-changed'
  /** The published pages could not be read: nothing can be signed now. */
  | 'unavailable';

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
    /** False: it is shown, and the language can be published without it (the native review). */
    readonly required: boolean;
    readonly progress: { readonly done: number; readonly total: number } | null;
  }[];
  readonly fixedLists:
    | readonly { readonly list: string; readonly total: number; readonly translated: number }[]
    | null;
  readonly legalPages: readonly {
    readonly page: LegalPage;
    readonly status: LegalPageStatus;
    /** The version people read now; null: none, or it could not be read. */
    readonly versionNo: number | null;
    readonly publishedAt: string | null;
  }[];
  /** The newest sign-off of the site's legal pages, even one a later change of the English voided. */
  readonly legalSignOff: LegalSignOff | null;
  /** Names the English shown here, to send with a sign-off; null while a page is not published. */
  readonly legalVersion: string | null;
  readonly nativeReview: { readonly signedAt: string; readonly byYou: boolean } | null;
}

/** Signs the native reviewer's check (`languages.translation.approve`). */
export const TRANSLATION_APPROVE_PERMISSION = 'languages.translation.approve';
export const gatePath = (code: string) => `${languagePath(code)}/gate`;
/** One sign-off for the site: it counts for every language. */
export const LEGAL_SIGN_OFFS_PATH = 'languages/admin/legal-sign-offs';
export const legalSignOffFilePath = (id: string) => `${LEGAL_SIGN_OFFS_PATH}/${id}/file`;
/** The names of the fixed lists that need human review in one language (ADR-0068 decision 5). */
export const fixedTextsPath = (code: string) => `${languagePath(code)}/fixed-texts`;
export type FixedListId =
  'categories' | 'attributes' | 'attribute-values' | 'tags' | 'certificates';
export interface FixedTextFlags {
  readonly lists: readonly {
    readonly list: FixedListId;
    readonly translated: number;
    readonly flagged: number;
    /** Names the flagged words that were read, to send with "Mark as reviewed"; null for none. */
    readonly digest: string | null;
  }[];
  readonly texts: readonly {
    readonly list: FixedListId;
    readonly ref: string;
    readonly name: string;
    readonly original: string | null;
  }[];
}
export const nativeReviewPath = (code: string) => `${languagePath(code)}/native-review`;
/** How many buyers keep the language (the Turn off impact line; manage key). */
export const turnOffImpactPath = (code: string) => `${languagePath(code)}/turn-off-impact`;
/** The approval file: a PDF of at most 5 MiB (the API checks again). */
export const MAX_SIGN_OFF_FILE_BYTES = 5 * 1024 * 1024;
/** The Translations list of one language, where its texts are written and reviewed. */
export const translationsHref = (code: string) =>
  `/content/translations?language=${encodeURIComponent(code)}`;

// ---- the three surfaces (ADR-0068 decision 4) ---------------------------------------------------

/** Where a language is published, each on its own: the site with its emails, and the two panels. */
export const LANGUAGE_SURFACES = ['site', 'seller-panel', 'admin-panel'] as const;
export type LanguageSurface = (typeof LANGUAGE_SURFACES)[number];
export const PANEL_SURFACES = ['seller-panel', 'admin-panel'] as const;
export type PanelSurface = (typeof PANEL_SURFACES)[number];

/** Both panels start in English, whatever the Market's default is: it has no panel state. */
export const PANEL_DEFAULT_LANGUAGE = 'en';

/**
 * Whether staff can open a panel in a language that is not published there yet. Until they can,
 * nobody can say they saw its pages, so the page keeps "pages seen" and Publish of that panel off
 * (FE-20261225-panel-language-draft-preview). The PR that builds the preview of a panel turns its
 * value to true.
 */
export const PANEL_PREVIEW_READY: Readonly<Record<PanelSurface, boolean>> = {
  'seller-panel': true,
  'admin-panel': true,
};

export interface SurfaceState {
  readonly surface: LanguageSurface;
  readonly state: LanguageState;
  readonly version: number;
  readonly everPublished: boolean;
  readonly updatedAt: string | null;
  readonly ready: boolean;
  readonly checksLeft: number;
}

/** `GET languages/admin/language-surfaces`: every added language on the three surfaces. */
export interface LanguageSurfaces {
  readonly defaults: { readonly site: string; readonly panels: string };
  readonly languages: readonly {
    readonly code: string;
    readonly surfaces: readonly SurfaceState[];
  }[];
}

export const LANGUAGE_SURFACES_PATH = 'languages/admin/language-surfaces';

/** Whether a language can be published on the panels: an added one that is not English. */
export const hasPanels = (language: MarketLanguage): boolean =>
  !language.isDefault && language.code !== PANEL_DEFAULT_LANGUAGE;

/** The page of one language, open on a surface; the site is the page without a parameter. */
export const surfaceHref = (code: string, surface: LanguageSurface): string =>
  surface === 'site' ? languageHref(code) : `${languageHref(code)}?surface=${surface}`;

export const panelPath = (code: string, surface: PanelSurface) =>
  `${languagePath(code)}/panels/${surface}`;
export const panelGatePath = (code: string, surface: PanelSurface) =>
  `${panelPath(code, surface)}/gate`;
export const historyPath = (code: string, surface: LanguageSurface) =>
  `${languagePath(code)}/history?surface=${surface}`;

export const PANEL_GATE_CHECKS = ['panel-texts', 'sensitive-texts', 'pages-seen'] as const;
export type PanelGateCheck = (typeof PANEL_GATE_CHECKS)[number];

/** `GET .../panels/:surface/gate`: the state of a language on one panel and its three checks. */
export interface PanelLanguageGate {
  readonly language: string;
  readonly surface: PanelSurface;
  readonly state: LanguageState;
  /** 0 until the first change. */
  readonly version: number;
  readonly everPublished: boolean;
  readonly pagesSeen: {
    readonly at: string;
    /** Null when no admin looked: a check of the release stands there. */
    readonly byAccountId: string | null;
    readonly byReleaseCheck?: string | null;
  } | null;
  readonly ready: boolean;
  readonly checksLeft: number;
  readonly checks: readonly {
    readonly id: PanelGateCheck;
    readonly done: boolean;
    readonly progress: { readonly done: number; readonly total: number } | null;
  }[];
}

// ---- translators ----------------------------------------------------------------------------------

export const TRANSLATOR_SCOPES_PATH = 'languages/admin/translator-scopes';
export const translatorScopePath = (accountId: string) => `${TRANSLATOR_SCOPES_PATH}/${accountId}`;

/** What an account may translate. It gives no permission; it only limits. */
export interface TranslatorScope {
  readonly accountId: string;
  readonly languages: readonly string[];
  readonly surfaces: readonly LanguageSurface[];
  readonly version: number;
}

export interface TranslatorScopes {
  readonly scopes: readonly TranslatorScope[];
}

/** An admin account as the Translators card names it. */
export interface TranslatorPerson {
  readonly accountId: string;
  /** The display name, or the email when there is none. */
  readonly name: string;
  readonly email: string;
  readonly role: string;
  readonly active: boolean;
}
