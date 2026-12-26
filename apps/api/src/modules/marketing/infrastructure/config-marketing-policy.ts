import type { CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { MarketConfig } from '../../../platform/market-config/market-config';
import { topicsAreOpen, type AdviserTopicsFacade } from '../../tax/contracts/adviser-topics.contract';
import type {
  CampaignEmailSettings,
  MarketingPolicy,
  MarketingSettings,
  ReferralRewardTax,
} from '../application/ports/marketing-policy';

type CampaignEmailsConfig = NonNullable<NonNullable<MarketConfig['marketing']>['campaignEmails']>;

/** One run of the job sends at most this long over all Markets; it holds its lock for 120 s. */
const RUN_BUDGET_MS = 90_000;

/** The Market's marketing settings from Market config; none configured means unavailable. */
export class ConfigMarketingPolicy implements MarketingPolicy, ReferralRewardTax {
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

  settings(market: MarketContext): MarketingSettings | null {
    const config = this.markets.get(market.marketId);
    if (config.marketing === undefined) return null;
    const margin = config.promotions?.referral?.costCheck;
    return {
      currency: config.defaultCurrency,
      timeZone: config.timezone,
      budgetStepUpMinor: BigInt(config.marketing.budgetStepUpMinor),
      startingOccasions: config.marketing.occasions,
      campaignDisplay: config.marketing.campaignDisplay ?? false,
      campaignLinks: config.marketing.campaignLinks?.enabled === true,
      campaignEmails: this.#emails(config.marketing.campaignEmails),
      sellerReferral: config.marketing.sellerReferral?.enabled === true,
      commissionRateBps: config.commissionPayouts?.defaultRateBps ?? null,
      orderMargin:
        margin === undefined
          ? null
          : {
              exampleOrderMinor: BigInt(margin.exampleOrderMinor),
              paymentFeeBps: margin.paymentFeeBps,
              paymentFeeFixedMinor: BigInt(margin.paymentFeeFixedMinor),
              includedTaxBps: config.pricesIncludeTax
                ? (config.commissionPayouts?.provisionalTaxRateBps ?? 0)
                : 0,
            },
    };
  }

  #emails(config: CampaignEmailsConfig | undefined): CampaignEmailSettings | null {
    if (config === undefined) return null;
    return {
      mode: config.mode,
      pushMode: config.pushMode ?? 'off',
      testAccountIds: (config.testAccountIds ?? []).map((id) => id as Id<'Account'>),
      approvalAbove: config.approvalAbove,
      holdOutBps: config.holdOutBps,
      linkOrigin: config.linkOrigin,
      runBudgetMs: Math.floor(RUN_BUDGET_MS / this.markets.hostedMarketIds().length),
    };
  }
}
