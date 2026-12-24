import type { CallContext } from '@mondapac/shared-kernel';

/** One language of the Market as a page that keeps a text per language shows it. */
export interface ContentLanguage {
  readonly code: string;
  /** The language's name in itself; null when the supported-language registry does not list it. */
  readonly nativeName: string | null;
  readonly englishName: string | null;
  readonly direction: 'ltr' | 'rtl' | null;
  /** `published`: buyers may read it now; `draft`: written ahead; `turned-off`: not offered. */
  readonly state: 'draft' | 'published' | 'turned-off';
  /** The Market's default language: always first, always `published`. */
  readonly isDefault: boolean;
  /** Whether a text may be written in it now. A turned-off language keeps its texts, read only. */
  readonly writable: boolean;
}

/**
 * The Market's languages with their names, direction and state, for an admin page that keeps a
 * text per language (brands upgrade PR 3.1; ADR-0057): never a fixed list of languages. The
 * `languages` module binds it. Unlike `MarketLanguages`, a store that cannot be read answers null,
 * so the page says so instead of showing the default language as the only one. Null for a caller
 * who is not an admin as well.
 */
export interface ContentLanguages {
  /** The default language first, then every other one in registry order. */
  contentLanguages(context: CallContext): Promise<readonly ContentLanguage[] | null>;
}

export const CONTENT_LANGUAGES = Symbol('CONTENT_LANGUAGES');
