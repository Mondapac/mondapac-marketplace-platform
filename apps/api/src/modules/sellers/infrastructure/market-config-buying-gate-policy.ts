import type { MarketContext } from '@mondapac/shared-kernel';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { BuyingGatePolicy } from '../application/ports/buying-gate';

/**
 * {@link BuyingGatePolicy} on `sellers.taxRegistrationGate` of the Market's configuration. Left out
 * means on (ADR-0073 decision 3.4): only a Market that says off lets an unsettled seller sell.
 */
export class MarketConfigBuyingGatePolicy implements BuyingGatePolicy {
  constructor(private readonly markets: MarketRegistry) {}

  enforced(market: MarketContext): boolean {
    return this.markets.get(market.marketId).sellers?.taxRegistrationGate?.enforced ?? true;
  }
}
