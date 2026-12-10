import type { MarketContext } from '@mondapac/shared-kernel';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { AgeRuleRegions } from '../application/ports/category-age-rule.store';

/**
 * {@link AgeRuleRegions} on the Market file: the region (state) codes of its address format. A
 * Market with no sellers section, or whose address has no regions, has none.
 */
export class ConfigAgeRuleRegions implements AgeRuleRegions {
  constructor(private readonly markets: MarketRegistry) {}

  regionsOf(market: MarketContext): readonly string[] {
    return this.markets.get(market.marketId).sellers?.address.regions ?? [];
  }
}
