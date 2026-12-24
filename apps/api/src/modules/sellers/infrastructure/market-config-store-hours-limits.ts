import type { MarketContext } from '@mondapac/shared-kernel';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { StoreHoursLimitsPolicy } from '../application/ports/store-hours-limits-policy';
import type { StoreHoursLimits } from '../domain/store-hours';

/** {@link StoreHoursLimitsPolicy} on the Market's `sellers.storeHours`. */
export class MarketConfigStoreHoursLimits implements StoreHoursLimitsPolicy {
  constructor(private readonly markets: MarketRegistry) {}

  limits(market: MarketContext): StoreHoursLimits | null {
    return this.markets.get(market.marketId).sellers?.storeHours ?? null;
  }
}
