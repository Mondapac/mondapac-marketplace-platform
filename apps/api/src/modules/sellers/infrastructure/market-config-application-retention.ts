import type { MarketContext } from '@mondapac/shared-kernel';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import type {
  ApplicationRetention,
  ApplicationRetentionPolicy,
} from '../application/ports/abandoned-applications';

/** {@link ApplicationRetentionPolicy} on `sellers.applicationRetention`; a kind left out is kept. */
export class MarketConfigApplicationRetention implements ApplicationRetentionPolicy {
  constructor(private readonly markets: MarketRegistry) {}

  retentionOf(market: MarketContext): ApplicationRetention {
    const retention = this.markets.get(market.marketId).sellers?.applicationRetention;
    return {
      unfinished: retention?.unfinishedDays ?? null,
      rejected: retention?.rejectedDays ?? null,
    };
  }
}
