import type { MarketContext } from '@mondapac/shared-kernel';
import type { MarketLocales } from '../../../platform/languages/market-locales';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import type {
  StoreProfileLocales,
  StoreProfileLocalesPolicy,
} from '../application/ports/store-profile-locales';

/**
 * {@link StoreProfileLocalesPolicy} on the Market's configuration (`defaultLocale`,
 * `supportedLocales`, which the languages snapshot replaces when given: Draft and Published
 * languages, ADR-0057). A Market this Region Stack does not host throws.
 */
export class MarketConfigStoreProfileLocales implements StoreProfileLocalesPolicy {
  constructor(
    private readonly markets: MarketRegistry,
    private readonly languages?: MarketLocales,
  ) {}

  locales(market: MarketContext): StoreProfileLocales {
    const config = this.markets.get(market.marketId);
    return {
      defaultLocale: config.defaultLocale,
      supportedLocales: this.languages?.writable(market) ?? config.supportedLocales,
    };
  }
}
