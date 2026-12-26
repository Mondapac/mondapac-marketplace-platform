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
} from '../application/ports/loyalty-policy';

/** {@link LoyaltyPolicy} and {@link ProgramPolicy} from Market config; what is not configured is off. */
export class ConfigLoyaltyPolicy implements LoyaltyPolicy, ProgramPolicy {
  constructor(
    private readonly markets: MarketRegistry,
    private readonly tax: AdviserTopicsFacade,
  ) {}

  async taxConfirmed(context: CallContext): Promise<boolean> {
    const { promotions } = this.markets.get(context.market.marketId);
    // The topic is asked only once the Market's own flag is on: both locks are needed.
    if (promotions?.gstRulingConfirmed !== true) return false;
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
}
