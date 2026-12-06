import type { CallContext, MarketContext } from '@mondapac/shared-kernel';
import type { MarketLanguages } from '../../../platform/languages/market-languages';
import type { ReadMarketLanguages } from '../application/use-cases/read-market-languages.use-case';
import type { LanguagesFacade } from '../contracts/languages.facade';

/**
 * {@link LanguagesFacade} over `languages.read-market-languages`. A refused call (the system actor)
 * answers the default language alone, like an unreadable store: the safe value.
 */
export class LanguagesFacadeImplementation implements LanguagesFacade, MarketLanguages {
  constructor(
    private readonly read: ReadMarketLanguages,
    private readonly defaults: { defaultLanguage(market: MarketContext): string },
  ) {}

  publishedLanguages(context: CallContext): Promise<readonly string[]> {
    return this.languages(context, 'published');
  }

  writableLanguages(context: CallContext): Promise<readonly string[]> {
    return this.languages(context, 'writable');
  }

  private async languages(
    context: CallContext,
    scope: 'published' | 'writable',
  ): Promise<readonly string[]> {
    const result = await this.read.execute(context, { scope });
    return result.ok ? result.value : [this.defaults.defaultLanguage(context.market)];
  }
}
