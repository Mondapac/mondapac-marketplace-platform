import type { CallContext, MarketContext } from '@mondapac/shared-kernel';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import {
  topicsAreOpen,
  type AdviserTopicsFacade,
} from '../../tax/contracts/adviser-topics.contract';
import type {
  LoyaltyPolicy,
  LoyaltySettings,
  ProgramPolicy,
  ProgramSettings,
  ShopPointsPolicy,
  ShopPointsSettings,
} from '../application/ports/loyalty-policy';

/**
 * The policies of loyalty from Market config; what is not configured is off. The limits here are the
 * starting values: `StoredLoyaltyPolicy` puts what an admin set in their place.
 */
export class ConfigLoyaltyPolicy implements LoyaltyPolicy, ProgramPolicy, ShopPointsPolicy {
  constructor(
    private readonly markets: MarketRegistry,
    private readonly tax: AdviserTopicsFacade,
  ) {}

  taxConfirmed(context: CallContext): Promise<boolean> {
    return topicsAreOpen(this.tax, context, ['gifts-and-credit']);
  }

  settings(market: MarketContext): LoyaltySettings {
    const { loyalty, timezone } = this.markets.get(market.marketId);
    return {
      enabled: loyalty?.enabled === true,
      timeZone: timezone,
    };
  }

  program(market: MarketContext): ProgramSettings | null {
    const { loyalty, defaultCurrency } = this.markets.get(market.marketId);
    if (loyalty === undefined) return null;
    return {
      ...this.settings(market),
      currency: defaultCurrency,
      maxRewardMinor: BigInt(loyalty.maxRewardMinor),
      minDeliveryPoints: loyalty.minDeliveryPoints,
      minPlanMonthPoints: loyalty.minPlanMonthPoints,
      lossNoticeOn: loyalty.lossNoticeOn,
      maxReturnBps: loyalty.maxReturnBps,
      corrections: loyalty.corrections ?? null,
    };
  }

  shopPoints(market: MarketContext): ShopPointsSettings | null {
    const { loyalty, defaultCurrency } = this.markets.get(market.marketId);
    if (loyalty?.shopPoints === undefined) return null;
    const { enabled, maxPerMajor, startPricePer100Minor } = loyalty.shopPoints;
    return {
      enabled,
      maxPerMajor,
      startPricePer100: BigInt(startPricePer100Minor),
      currency: defaultCurrency,
    };
  }
}
