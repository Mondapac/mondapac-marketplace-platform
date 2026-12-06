import type { CallContext } from '@mondapac/shared-kernel';
import type { TranslationCatalogue } from './translation-catalogue';

/**
 * What other modules may ask languages (ADR-0057 decision 1: they read it through their own ports
 * and never import its internals). Both answers start with the Market's default language. A store
 * that cannot be read answers the default language alone, never an error (the safe value,
 * decision 6). Any caller of a request may ask; the system actor (a worker sending buyer mail) may ask for the translation catalogue only, which it reads through its own use case.
 */
export interface LanguagesFacade {
  /** The languages buyers may choose in the Market: the default, then every Published one. */
  publishedLanguages(context: CallContext): Promise<readonly string[]>;
  /**
   * The languages texts may be written in (catalogue, area names): the default, then every Draft
   * and Published one (design section 8: "Draft and Published to write, Published to show").
   */
  writableLanguages(context: CallContext): Promise<readonly string[]>;
  /**
   * The Reviewed texts of a Published language and their version (buyer mail, buyer site), or null
   * for the default language, a language that is not Published, or a store that cannot be read:
   * the caller then uses the English of the code (ADR-0057 decision 6, the safe value).
   */
  translationCatalogue(
    context: CallContext,
    language: string,
  ): Promise<TranslationCatalogue | null>;
}

export const LANGUAGES_FACADE = Symbol('LANGUAGES_FACADE');
