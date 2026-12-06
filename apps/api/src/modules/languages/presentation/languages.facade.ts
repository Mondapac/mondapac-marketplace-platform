import type { CallContext, MarketContext } from '@mondapac/shared-kernel';
import type { MarketLanguages } from '../../../platform/languages/market-languages';
import type { ReadMarketLanguages } from '../application/use-cases/read-market-languages.use-case';
import type { ReadMailCatalogue } from '../application/use-cases/read-mail-catalogue.use-case';
import type { ReadTranslationCatalogue } from '../application/use-cases/read-translation-catalogue.use-case';
import type { LanguagesFacade } from '../contracts/languages.facade';
import type { TranslationCatalogue } from '../contracts/translation-catalogue';

/**
 * {@link LanguagesFacade} over `languages.read-market-languages`. A refused call (the system actor)
 * answers the default language alone, like an unreadable store: the safe value.
 */
export class LanguagesFacadeImplementation implements LanguagesFacade, MarketLanguages {
  constructor(
    private readonly read: ReadMarketLanguages,
    private readonly defaults: { defaultLanguage(market: MarketContext): string },
    private readonly catalogue: ReadTranslationCatalogue,
    private readonly mailCatalogue: ReadMailCatalogue,
  ) {}

  publishedLanguages(context: CallContext): Promise<readonly string[]> {
    return this.languages(context, 'published');
  }

  writableLanguages(context: CallContext): Promise<readonly string[]> {
    return this.languages(context, 'writable');
  }

  async translationCatalogue(
    context: CallContext,
    language: string,
  ): Promise<TranslationCatalogue | null> {
    try {
      // The system actor (a worker sending buyer mail) reads through its own use case.
      const result =
        context.actor.kind === 'system'
          ? await this.mailCatalogue.execute(context, { language })
          : await this.catalogue.execute(context, { language });
      return result.ok ? result.value : null;
    } catch {
      return null;
    }
  }

  private async languages(
    context: CallContext,
    scope: 'published' | 'writable',
  ): Promise<readonly string[]> {
    const result = await this.read.execute(context, { scope });
    return result.ok ? result.value : [this.defaults.defaultLanguage(context.market)];
  }
}
