import type { MarketContext } from '@mondapac/shared-kernel';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { MarketDefaultLanguage } from '../application/ports/market-default-language';

/** The Market's `defaultLocale` (a bare language code since build phase 1), read through the registry. */
export class ConfigMarketDefaultLanguage implements MarketDefaultLanguage {
  constructor(private readonly markets: MarketRegistry) {}

  defaultLanguage(market: MarketContext): string {
    return this.markets.get(market.marketId).defaultLocale;
  }
}
