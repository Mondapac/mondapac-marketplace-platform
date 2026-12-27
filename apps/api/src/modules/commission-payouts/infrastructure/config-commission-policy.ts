import type { CallContext, MarketContext } from '@mondapac/shared-kernel';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import {
  topicsAreOpen,
  type AdviserTopicsFacade,
} from '../../tax/contracts/adviser-topics.contract';
import type {
  CommissionPolicy,
  CommissionRewardTax,
  CommissionSettings,
  FirstCommissionValues,
} from '../application/ports/commission-policy';

/** The Market's commission settings from Market config; none configured means unavailable. */
export class ConfigCommissionPolicy implements CommissionPolicy, CommissionRewardTax {
  constructor(
    private readonly markets: MarketRegistry,
    private readonly tax: AdviserTopicsFacade,
  ) {}

  rewardsOpen(context: CallContext): Promise<boolean> {
    return topicsAreOpen(this.tax, context, ['commission']);
  }

  firstValues(market: MarketContext): FirstCommissionValues | null {
    const settings = this.markets.get(market.marketId).commissionPayouts;
    if (settings === undefined) return null;
    return {
      generalRateBps: settings.defaultRateBps,
      exclusiveRule: settings.exclusiveCustomer ?? null,
    };
  }

  settings(market: MarketContext): CommissionSettings | null {
    const config = this.markets.get(market.marketId);
    const settings = config.commissionPayouts;
    if (settings === undefined) return null;
    return {
      provisionalTaxRateBps: settings.provisionalTaxRateBps,
      currency: config.defaultCurrency,
      timeZone: config.timezone,
      sellerDisputeLeadDays: settings.sellerDisputeLeadDays,
    };
  }
}
