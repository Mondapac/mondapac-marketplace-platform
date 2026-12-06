import type { CallContext } from '@mondapac/shared-kernel';

/**
 * The Market's buyer languages, for a module that may not import `languages` (identity imports no
 * module, ADR-0018 decision 4): the same answers as the languages facade, bound by the
 * `languages` module to its facade (ADR-0057). Both start with the Market's default language; an
 * unreadable store answers the default alone, never an error.
 */
export interface MarketLanguages {
  /** The default, then every Published language: what a buyer may choose. */
  publishedLanguages(context: CallContext): Promise<readonly string[]>;
  /** The default, then every Draft and Published language: what texts may be written in. */
  writableLanguages(context: CallContext): Promise<readonly string[]>;
}

export const MARKET_LANGUAGES = Symbol('MARKET_LANGUAGES');
