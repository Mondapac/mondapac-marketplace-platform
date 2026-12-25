import type { MarketContext } from '@mondapac/shared-kernel';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { MarketingPolicy, MarketingSettings } from '../application/ports/marketing-policy';

/** The Market's marketing settings from Market config; none configured means unavailable. */
export class ConfigMarketingPolicy implements MarketingPolicy {
  constructor(private readonly markets: MarketRegistry) {}

  settings(market: MarketContext): MarketingSettings | null {
    const config = this.markets.get(market.marketId);
    if (config.marketing === undefined) return null;
    return {
      currency: config.defaultCurrency,
      timeZone: config.timezone,
      budgetStepUpMinor: BigInt(config.marketing.budgetStepUpMinor),
      occasions: config.marketing.occasions,
      campaignDisplay: config.marketing.campaignDisplay ?? false,
      campaignLinks: config.marketing.campaignLinks?.enabled === true,
      sellerReferral: config.marketing.sellerReferral?.enabled === true,
      rewardsAllowed: config.promotions?.gstRulingConfirmed === true,
      commissionRateBps: config.commissionPayouts?.defaultRateBps ?? null,
    };
  }
}
