import type { CallContext, MarketContext } from '@mondapac/shared-kernel';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import { POINTS_REWARD_HARD_MAX_MINOR } from '../../loyalty';
import type { AdviserTopicsFacade } from '../../tax/contracts/adviser-topics.contract';
import type {
  FirstOrderSettings,
  PromotionsConfig,
  PromotionsPolicy,
  PromotionsSettings,
} from '../application/ports/promotions-policy';
import { PROMOTION_TAX_TOPICS, type PromotionTaxTopic } from '../domain/promotion';

/** The Market's promotions settings from Market config; none configured means unavailable. */
export class ConfigPromotionsPolicy implements PromotionsPolicy {
  constructor(
    private readonly markets: MarketRegistry,
    private readonly tax: AdviserTopicsFacade,
  ) {}

  async openTopics(context: CallContext): Promise<ReadonlySet<PromotionTaxTopic>> {
    const read = await this.tax.openTopics(context, PROMOTION_TAX_TOPICS);
    if (!read.ok) throw new Error(`tax topics: ${read.error.code}`);
    return new Set(PROMOTION_TAX_TOPICS.filter((topic) => read.value.has(topic)));
  }

  /** The file alone, without a change an admin made; {@link StoredPromotionsPolicy} adds them. */
  inForce(market: MarketContext): Promise<PromotionsSettings | null> {
    const settings = this.settings(market);
    return Promise.resolve(settings === null ? null : { ...settings, limitsApplied: true });
  }

  settings(market: MarketContext): PromotionsConfig | null {
    const config = this.markets.get(market.marketId);
    const promotions = config.promotions;
    if (promotions === undefined) return null;
    const firstOrder = promotions.firstOrder;
    const defaults: FirstOrderSettings | null =
      firstOrder === undefined
        ? null
        : {
            enabled: firstOrder.enabled,
            kind: firstOrder.kind,
            percentBps: firstOrder.percentBps ?? null,
            amountMinor:
              firstOrder.amountMinor === undefined ? null : BigInt(firstOrder.amountMinor),
            capMinor: firstOrder.capMinor === undefined ? null : BigInt(firstOrder.capMinor),
            minSpendMinor: BigInt(firstOrder.minSpendMinor),
            monthlyBudgetMinor: BigInt(firstOrder.monthlyBudgetMinor),
          };
    return {
      currency: config.defaultCurrency,
      pricesIncludeTax: config.pricesIncludeTax,
      rules: {
        sellerMaxDiscountBps: promotions.sellerMaxDiscountBps,
        priorApprovalDiscountBps: promotions.priorApprovalDiscountBps,
        newSellerDays: promotions.newSellerDays,
        platformBudgetStepUpMinor: BigInt(promotions.platformBudgetStepUpMinor),
        giftWithPurchase: promotions.giftWithPurchase ?? false,
        shopCustomerGroups: promotions.shopCustomerGroups ?? false,
        nearExpirySale: promotions.nearExpirySale ?? false,
        customerGroupReturningDays: promotions.customerGroup?.defaultReturningDays ?? null,
        referral:
          promotions.referral === undefined
            ? null
            : {
                maxRewardMinor: BigInt(promotions.referral.maxRewardMinor),
                maxRewardedPerReferrer: promotions.referral.maxRewardedPerReferrer,
                qualifyWithinDays: promotions.referral.qualifyWithinDays,
                codeLength: promotions.referral.codeLength,
                alphabet: promotions.referral.alphabet,
              },
        cashback:
          promotions.cashback === undefined
            ? null
            : {
                maxBps: promotions.cashback.maxBps,
                maxCapMinor: BigInt(promotions.cashback.maxCapMinor),
                sellerMinBps: promotions.cashback.sellerMinBps ?? null,
              },
      },
      lineDiscountCapBps: promotions.lineDiscountCapBps,
      freeShippingThresholdMinor: BigInt(promotions.freeShippingThresholdMinor),
      maxActivePromotionsPerSeller: promotions.maxActivePromotionsPerSeller,
      batchCodes: promotions.batchCodes ?? null,
      apologyLimits:
        promotions.apologyCoupons === undefined
          ? null
          : {
              perOrderMinor: BigInt(promotions.apologyCoupons.perOrderMinor),
              monthlyPerStaffMinor: BigInt(promotions.apologyCoupons.monthlyPerStaffMinor),
            },
      giftLimits:
        promotions.apologyCoupons === undefined || promotions.giftCoupons === undefined
          ? null
          : {
              perCustomerMonthlyMinor: BigInt(promotions.giftCoupons.perCustomerMonthlyMinor),
              // One month for all an admin gives.
              monthlyPerStaffMinor: BigInt(promotions.apologyCoupons.monthlyPerStaffMinor),
            },
      // Loyalty checks a reward against the limit an admin sets there when it is published; this one is
      // the last guard, so it is the hard maximum and never stops a reward that buyers were promised.
      pointsRewardMaxMinor: config.loyalty === undefined ? null : POINTS_REWARD_HARD_MAX_MINOR,
      firstOrderDefaults: defaults,
      timeZone: config.timezone,
      referralOrderMargin:
        promotions.referral?.costCheck === undefined
          ? null
          : {
              exampleOrderMinor: BigInt(promotions.referral.costCheck.exampleOrderMinor),
              paymentFeeBps: promotions.referral.costCheck.paymentFeeBps,
              paymentFeeFixedMinor: BigInt(promotions.referral.costCheck.paymentFeeFixedMinor),
            },
      provisionalTaxRateBps: config.commissionPayouts?.provisionalTaxRateBps ?? null,
    };
  }
}
