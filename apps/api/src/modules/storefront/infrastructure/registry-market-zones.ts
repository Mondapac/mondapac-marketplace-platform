import type { MarketId } from '@mondapac/shared-kernel';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { MarketZones } from '../application/ports/market-zones';

/** The Market's time zone from its configuration; null for a Market not hosted here. */
export class RegistryMarketZones implements MarketZones {
  constructor(private readonly markets: MarketRegistry) {}

  zoneOf(market: MarketId): string | null {
    return this.markets.isHosted(market) ? this.markets.get(market).timezone : null;
  }
}
