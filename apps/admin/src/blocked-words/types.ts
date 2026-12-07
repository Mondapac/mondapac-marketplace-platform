// The Blocked words page of the admin panel (Settings › Content › Blocked words; unified blocked
// words build phase 3). The routes are the API's `settings` module: the list of one language, its
// counts and export, the categories, and the writes (each asks a fresh two-step code).

export const BLOCKED_WORDS_PATH = 'settings/admin/content/blocked-words';
export const BLOCKED_WORDS_CATEGORIES_PATH = `${BLOCKED_WORDS_PATH}/categories`;
export const BLOCKED_WORDS_HREF = '/settings/blocked-words';
export const BLOCKED_WORDS_SAVED_KEY = 'admin.settings.blocked-words';
export const LANGUAGE_COOKIE = 'blocked-words-language';

export const CONTENT_VIEW_PERMISSION = 'settings.content.view';
export const CONTENT_MANAGE_PERMISSION = 'settings.content.manage';

/** The views of the list; the first is the API's default. */
export const BLOCKED_WORD_VIEWS = ['live', 'removed', 'all'] as const;
export type BlockedWordView = (typeof BLOCKED_WORD_VIEWS)[number];

export const BLOCKED_WORD_AREAS = ['catalogue', 'reviews', 'assistant'] as const;
export type BlockedWordArea = (typeof BLOCKED_WORD_AREAS)[number];
export const BLOCKED_WORD_ACTIONS = ['refuse', 'hold', 'off'] as const;
export type BlockedWordAction = (typeof BLOCKED_WORD_ACTIONS)[number];

/** What the Categories dialog names a category in: the three buyer languages of the platform. */
export const NAME_LANGUAGES = ['en', 'fa', 'ar'] as const;

/** The most words one add takes, and how many one language may hold (the API judges both). */
export const WORDS_PER_ADD = 50;
export const MAX_IMPORT_BYTES = 45_000;
export const MAX_BULK_WORDS = 200;

export interface BlockedWordRow {
  readonly id: string;
  readonly word: string;
  readonly categoryId: string;
  readonly source: 'base' | 'admin';
  readonly note: string | null;
  readonly addedAt: string;
  readonly removedAt: string | null;
}

export interface BlockedWordCategory {
  readonly id: string;
  readonly code: string | null;
  readonly names: Readonly<Record<string, string>>;
  readonly actions: Readonly<Record<BlockedWordArea, BlockedWordAction>>;
  readonly archived: boolean;
  readonly version: number;
  /** Live words in the category, every language. */
  readonly words: number;
}

/** A language the page can work on. */
export interface BlockedWordLanguage {
  readonly code: string;
  readonly englishName: string;
  readonly nativeName: string;
  readonly direction: 'ltr' | 'rtl';
}

/** What the list answers besides the rows (the contract's own fields come with it). */
export interface BlockedWordAnswer {
  readonly language: string;
  readonly live: number;
  readonly limit: number;
  readonly languages: readonly {
    readonly code: string;
    readonly englishName: string;
    readonly live: number;
  }[];
}

export interface ImportReport {
  readonly dryRun: boolean;
  readonly rowsRead: number;
  readonly toAdd: number;
  readonly added: number;
  readonly alreadyListed: number;
  readonly refused: number;
  readonly refusedRows: readonly { readonly row: number; readonly reason: string }[];
}

export interface TestAnswer {
  readonly outcome: Readonly<Record<BlockedWordArea, 'clear' | 'hold' | 'refuse'>>;
  readonly hits: readonly {
    readonly id: string;
    readonly language: string;
    readonly word: string;
    readonly categoryId: string;
  }[];
}

/** A category's name in the panel's language, else English, else any name it has. */
export function categoryLabel(category: BlockedWordCategory, locale: string): string {
  return (
    category.names[locale] ??
    category.names['en'] ??
    Object.values(category.names)[0] ??
    category.code ??
    ''
  );
}

const RTL = new Set(['ar', 'fa', 'he', 'ur', 'ps', 'sd', 'ku', 'dv', 'yi']);

/** A language by its code: the English name (when the API gave one) and its own name. */
export function languageOf(code: string, englishName?: string): BlockedWordLanguage {
  let english = englishName;
  let native: string;
  try {
    english ??= new Intl.DisplayNames(['en'], { type: 'language' }).of(code) ?? code;
    native = new Intl.DisplayNames([code], { type: 'language' }).of(code) ?? english;
  } catch {
    english ??= code;
    native = english;
  }
  return {
    code,
    englishName: english ?? code,
    nativeName: native,
    direction: RTL.has(code) ? 'rtl' : 'ltr',
  };
}

/** The XLSX file as base64 (the API reads it in the import's closed body). */
export async function fileAsBase64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/** One page of "Scan existing content" (the API's answer; never a text or a word). */
export interface ScanAnswer {
  readonly sources: readonly { readonly kind: string; readonly label: string }[];
  readonly page: {
    readonly source: string;
    readonly scanned: number;
    readonly hits: readonly ScanHit[];
    readonly next: string | null;
  } | null;
}

export interface ScanHit {
  readonly kind: string;
  readonly recordId: string;
  readonly sellerId: string | null;
  readonly field: string;
  readonly categories: readonly { readonly id: string; readonly name: string }[];
}

/** The admin page that shows a scanned record: the seller's page for a store name or an Offer. */
export function scanHitHref(hit: ScanHit): string | null {
  if (hit.kind === 'customer-name') return `/customers/${hit.recordId}`;
  const seller = hit.sellerId ?? (hit.kind === 'store-name' ? hit.recordId : null);
  return seller === null ? null : `/sellers/${seller}`;
}
