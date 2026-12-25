import type { MarketContext } from '@mondapac/shared-kernel';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { ConsentPolicy } from '../application/ports/consent-policy';

/** {@link ConsentPolicy} over the Market configuration; a Market that says nothing has it off. */
export class ConfigConsentPolicy implements ConsentPolicy {
  constructor(private readonly markets: MarketRegistry) {}

  emailKindsEnabled(market: MarketContext): boolean {
    return this.markets.get(market.marketId).notifications?.emailKinds?.enabled === true;
  }
}
