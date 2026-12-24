import type { MarketContext } from '@mondapac/shared-kernel';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { MarketRegions, MarketZone } from '../application/ports/market-zone';

/** {@link MarketZone} and {@link MarketRegions} from the Market's configuration. */
export class RegistryMarketZone implements MarketZone, MarketRegions {
  constructor(private readonly markets: MarketRegistry) {}

  zoneOf(market: MarketContext): string {
    return this.markets.get(market.marketId).timezone;
  }

  currencyOf(market: MarketContext): string {
    return this.markets.get(market.marketId).defaultCurrency;
  }

  regionsOf(market: MarketContext): readonly string[] {
    return this.markets.get(market.marketId).sellers?.address.regions ?? [];
  }
}
