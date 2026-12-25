import type { MarketContext } from '@mondapac/shared-kernel';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { LoyaltyPolicy, LoyaltySettings } from '../application/ports/loyalty-policy';

/** {@link LoyaltyPolicy} from Market config; what is not configured is off. */
export class ConfigLoyaltyPolicy implements LoyaltyPolicy {
  constructor(private readonly markets: MarketRegistry) {}

  settings(market: MarketContext): LoyaltySettings {
    const { loyalty, promotions, defaultCurrency } = this.markets.get(market.marketId);
    const digits = new Intl.NumberFormat('en', {
      style: 'currency',
      currency: defaultCurrency,
    }).resolvedOptions().maximumFractionDigits!;
    return {
      enabled: loyalty?.enabled === true,
      // The Market's one flag for every reward the platform pays.
      taxConfirmed: promotions?.gstRulingConfirmed === true,
      minorUnitsPerMajor: 10n ** BigInt(digits),
    };
  }
}
