import { Logger } from '@nestjs/common';
import type { MarketContext } from '@mondapac/shared-kernel';
import type {
  BuyerLanguageCountRegistry,
  BuyerLanguageCountSource,
} from '../../../platform/languages/buyer-language-count';
import type { BuyerLanguageCounter } from '../application/ports/buyer-language-count';

/**
 * The owner of customer accounts (identity), bound at start by `LanguagesGateBindingModule`.
 * Unbound or failing, the count is null (unknown). Counts only.
 */
export class BuyerLanguageCountRegistryImpl
  implements BuyerLanguageCountRegistry, BuyerLanguageCounter
{
  readonly #logger = new Logger('BuyerLanguageCountRegistry');
  #source: BuyerLanguageCountSource | null = null;

  bind(source: BuyerLanguageCountSource): void {
    this.#source = source;
  }

  async count(market: MarketContext, language: string): Promise<number | null> {
    if (this.#source === null) return null;
    try {
      return await this.#source.count(market, language);
    } catch {
      this.#logger.warn({ msg: 'languages.buyer-count-failed', marketId: market.marketId });
      return null;
    }
  }
}
