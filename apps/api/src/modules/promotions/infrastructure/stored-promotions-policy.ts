import { Logger } from '@nestjs/common';
import type { CallContext, Clock, MarketContext } from '@mondapac/shared-kernel';
import { readLimits, StoredLimits, type LimitRepository } from '../../../platform/dated-limits';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type { AdviserTopicsFacade } from '../../tax/contracts/adviser-topics.contract';
import type {
  PromotionsConfig,
  PromotionsPolicy,
  PromotionsSettings,
} from '../application/ports/promotions-policy';
import type { PromotionTaxTopic } from '../domain/promotion';
import { PROMOTION_LIMITS, type PromotionLimit } from '../domain/promotion-limits';
import { ConfigPromotionsPolicy } from './config-promotions-policy';

/** The changes of the promotion limits, in promotions' own two tables. */
export const promotionLimitRepository = (prisma: PrismaService): LimitRepository<PromotionLimit> =>
  new StoredLimits(
    (market) => ({
      versions: prisma.tx(market).promotionsLimitVersion,
      locks: prisma.tx(market).promotionsLimitLock,
    }),
    PROMOTION_LIMITS,
  );

/** The starting value of a limit, from the `promotions` section of the Market file. */
export function promotionLimitOfFile(
  markets: MarketRegistry,
  { marketId }: MarketContext,
  setting: PromotionLimit,
): bigint | null {
  const file = markets.get(marketId).promotions;
  const apology = file?.apologyCoupons;
  const amounts: Record<PromotionLimit, number | undefined> = {
    'line-discount-cap': file?.lineDiscountCapBps,
    'seller-max-discount': file?.sellerMaxDiscountBps,
    'approval-above-discount': file?.priorApprovalDiscountBps,
    'new-seller-days': file?.newSellerDays,
    'referral-max-reward': file?.referral?.maxRewardMinor,
    'referral-max-friends': file?.referral?.maxRewardedPerReferrer,
    'referral-days': file?.referral?.qualifyWithinDays,
    'payment-fee-rate': file?.referral?.costCheck?.paymentFeeBps,
    'payment-fee-fixed': file?.referral?.costCheck?.paymentFeeFixedMinor,
    'cashback-max-rate': file?.cashback?.maxBps,
    'cashback-max-amount': file?.cashback?.maxCapMinor,
    // Absent: no seller pays cashback in this Market, which no limit switches on.
    'cashback-seller-min-rate': file?.cashback?.sellerMinBps,
    'apology-per-order': apology?.perOrderMinor,
    'staff-month': apology?.monthlyPerStaffMinor,
    'gift-per-customer-month': apology && file?.giftCoupons?.perCustomerMonthlyMinor,
  };
  const amount = amounts[setting];
  return amount === undefined ? null : BigInt(amount);
}

/** The settings of the file with the amounts in force in place of the file's. */
export function withLimits(
  file: PromotionsConfig,
  amounts: ReadonlyMap<PromotionLimit, bigint>,
): PromotionsSettings {
  const amountOf = (setting: PromotionLimit): bigint => {
    const amount = amounts.get(setting);
    // Asked only for a part of the settings that the file has, and then its limits are there too.
    if (amount === undefined) throw new Error(`promotions.limit-missing: ${setting}`);
    return amount;
  };
  const numberOf = (setting: PromotionLimit) => Number(amountOf(setting));
  const { rules, apologyLimits, giftLimits, referralOrderMargin } = file;
  const { referral, cashback } = rules;
  return {
    ...file,
    limitsApplied: true,
    lineDiscountCapBps: numberOf('line-discount-cap'),
    rules: {
      ...rules,
      sellerMaxDiscountBps: numberOf('seller-max-discount'),
      priorApprovalDiscountBps: numberOf('approval-above-discount'),
      newSellerDays: numberOf('new-seller-days'),
      referral: referral && {
        ...referral,
        maxRewardMinor: amountOf('referral-max-reward'),
        maxRewardedPerReferrer: numberOf('referral-max-friends'),
        qualifyWithinDays: numberOf('referral-days'),
      },
      cashback: cashback && {
        maxBps: numberOf('cashback-max-rate'),
        maxCapMinor: amountOf('cashback-max-amount'),
        sellerMinBps: cashback.sellerMinBps === null ? null : numberOf('cashback-seller-min-rate'),
      },
    },
    apologyLimits: apologyLimits && {
      perOrderMinor: amountOf('apology-per-order'),
      monthlyPerStaffMinor: amountOf('staff-month'),
    },
    giftLimits: giftLimits && {
      perCustomerMonthlyMinor: amountOf('gift-per-customer-month'),
      monthlyPerStaffMinor: amountOf('staff-month'),
    },
    referralOrderMargin: referralOrderMargin && {
      ...referralOrderMargin,
      paymentFeeBps: numberOf('payment-fee-rate'),
      paymentFeeFixedMinor: amountOf('payment-fee-fixed'),
    },
  };
}

/** {@link PromotionsPolicy} on the Market file and the changes an admin made. */
export class StoredPromotionsPolicy implements PromotionsPolicy {
  readonly #logger = new Logger('StoredPromotionsPolicy');
  readonly #file: ConfigPromotionsPolicy;

  constructor(
    private readonly markets: MarketRegistry,
    tax: AdviserTopicsFacade,
    private readonly repository: LimitRepository<PromotionLimit>,
    private readonly unitOfWork: UnitOfWork,
    private readonly clock: Clock,
  ) {
    this.#file = new ConfigPromotionsPolicy(markets, tax);
  }

  settings(market: MarketContext): PromotionsConfig | null {
    return this.#file.settings(market);
  }

  openTopics(context: CallContext): Promise<ReadonlySet<PromotionTaxTopic>> {
    return this.#file.openTopics(context);
  }

  async inForce(market: MarketContext): Promise<PromotionsSettings | null> {
    const file = this.settings(market);
    if (file === null) return null;
    try {
      const amounts = await readLimits(
        {
          repository: this.repository,
          definitions: PROMOTION_LIMITS,
          fileAmount: (of, setting) => promotionLimitOfFile(this.markets, of, setting),
          unitOfWork: this.unitOfWork,
          clock: this.clock,
        },
        market,
      );
      return withLimits(file, amounts);
    } catch (error) {
      this.#logger.error({
        msg: 'promotions.limits-unreadable',
        marketId: market.marketId,
        // The name only: a message can hold values, and whoever catches the error reduces it.
        error: error instanceof Error ? error.name : 'unknown',
      });
      throw error;
    }
  }
}
