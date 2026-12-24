import type { CallContext } from '@mondapac/shared-kernel';
import type { LanguagesFacade } from '../../languages';
import type { PageTranslations, PageTranslationSync } from '../application/ports/page-translations';

/** {@link PageTranslations} through the languages facade; a fault reads as "no translation". */
export class FacadePageTranslations implements PageTranslations {
  constructor(private readonly languages: LanguagesFacade) {}

  sync(
    context: CallContext,
    prefix: string,
    texts: readonly { readonly key: string; readonly english: string }[],
  ): Promise<PageTranslationSync> {
    return this.languages.syncPageTexts(context, prefix, texts);
  }

  async texts(
    context: CallContext,
    language: string,
    prefix: string,
  ): Promise<Readonly<Record<string, string>> | null> {
    try {
      return await this.languages.pageTexts(context, language, prefix);
    } catch {
      return null;
    }
  }

  async textsOf(
    context: CallContext,
    language: string,
    prefixes: readonly string[],
  ): Promise<Readonly<Record<string, string>> | null> {
    try {
      return await this.languages.pageTextsOf(context, language, prefixes);
    } catch {
      return null;
    }
  }

  async reviewedKeys(
    context: CallContext,
    keys: readonly string[],
  ): Promise<Readonly<Record<string, readonly string[]>> | null> {
    try {
      return await this.languages.reviewedPageKeys(context, keys);
    } catch {
      return null;
    }
  }
}
