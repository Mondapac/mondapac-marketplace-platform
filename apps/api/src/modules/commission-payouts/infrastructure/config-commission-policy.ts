import type { CallContext, MarketContext } from '@mondapac/shared-kernel';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import { topicsAreOpen, type AdviserTopicsFacade } from '../../tax/contracts/adviser-topics.contract';
import type {
  CommissionPolicy,
  CommissionRewardTax,
  CommissionSettings,
} from '../application/ports/commission-policy';

/** The Market's commission settings from Market config; none configured means unavailable. */
export class ConfigCommissionPolicy implements CommissionPolicy, CommissionRewardTax {
  constructor(
    private readonly markets: MarketRegistry,
    private readonly tax: AdviserTopicsFacade,
  ) {}

  async rewardsOpen(context: CallContext): Promise<boolean> {
    const { promotions } = this.markets.get(context.market.marketId);
    // The topic is asked only once the Market's own flag is on: both locks are needed.
    if (promotions?.gstRulingConfirmed !== true) return false;
    return topicsAreOpen(this.tax, context, ['commission']);
  }

  settings(market: MarketContext): CommissionSettings | null {
    const config = this.markets.get(market.marketId);
    const settings = config.commissionPayouts;
    if (settings === undefined) return null;
    return {
      defaultRateBps: settings.defaultRateBps,
      provisionalTaxRateBps: settings.provisionalTaxRateBps,
      currency: config.defaultCurrency,
      timeZone: config.timezone,
      exclusiveCustomer: settings.exclusiveCustomer ?? null,
      sellerDisputeLeadDays: settings.sellerDisputeLeadDays,
    };
  }
}
