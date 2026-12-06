import type { CallContext } from '@mondapac/shared-kernel';

/**
 * What other modules may ask languages (ADR-0057 decision 1: they read it through their own ports
 * and never import its internals). Both answers start with the Market's default language. A store
 * that cannot be read answers the default language alone, never an error (the safe value,
 * decision 6). Rule `anonymous`: any caller of a request may ask; the system actor may not.
 */
export interface LanguagesFacade {
  /** The languages buyers may choose in the Market: the default, then every Published one. */
  publishedLanguages(context: CallContext): Promise<readonly string[]>;
  /**
   * The languages texts may be written in (catalogue, area names): the default, then every Draft
   * and Published one (design section 8: "Draft and Published to write, Published to show").
   */
  writableLanguages(context: CallContext): Promise<readonly string[]>;
}

export const LANGUAGES_FACADE = Symbol('LANGUAGES_FACADE');
