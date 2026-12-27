import type { CallContext, MarketContext } from '@mondapac/shared-kernel';
import type { ApologyLimits } from '../../domain/apology';
import type { GiftLimits } from '../../domain/gift-coupon';
import type { PromotionRules, PromotionTaxTopic } from '../../domain/promotion';
import type { OrderMargin } from '../../domain/referral-terms';

/** The first-order discount as the calculation sees it. */
export interface FirstOrderSettings {
  readonly enabled: boolean;
  readonly kind: 'PERCENT' | 'FIXED';
  readonly percentBps: number | null;
  readonly amountMinor: bigint | null;
  readonly capMinor: bigint | null;
  readonly minSpendMinor: bigint;
  readonly monthlyBudgetMinor: bigint;
}

/** Generated codes of the Market (Market config `promotions.batchCodes`). */
export interface BatchCodeSettings {
  readonly codeLength: number;
  readonly alphabet: string;
  readonly maxPerBatch: number;
  readonly maxPerPromotion: number;
}

/**
 * The Market's promotions settings as the Market file has them, all in whole units. A limit an admin
 * changed is not in it: money is counted with {@link PromotionsSettings} only.
 */
export interface PromotionsConfig {
  /** The currency of every promotion and cart of the Market. */
  readonly currency: string;
  /** The Market's price convention: shown prices include tax (AU) or not. */
  readonly pricesIncludeTax: boolean;
  readonly rules: PromotionRules;
  /** All discounts together may take this share of a line, in basis points. */
  readonly lineDiscountCapBps: number;
  /** The Market default free-shipping threshold, minor units. */
  readonly freeShippingThresholdMinor: bigint;
  readonly wasPrice: { readonly windowDays: number; readonly minDaysAtPrice: number };
  /** The most promotions one seller may have active or waiting for approval at once. */
  readonly maxActivePromotionsPerSeller: number;
  /** Null: the Market allows no batches of generated codes. */
  readonly batchCodes: BatchCodeSettings | null;
  /** Null: no apology coupon can be given in the Market. */
  readonly apologyLimits: ApologyLimits | null;
  /** Null: no gift coupon can be given in the Market. */
  readonly giftLimits: GiftLimits | null;
  /** The most one coupon made from points takes off; null: the Market makes none. */
  readonly pointsRewardMaxMinor: bigint | null;
  /** The first-order discount until an admin edits it; null when the Market configures none. */
  readonly firstOrderDefaults: FirstOrderSettings | null;
  /** The Market's IANA zone: the first-order budget is per calendar month in it. */
  readonly timeZone: string;
  /**
   * The tax taken out of a line before the commission, for the test cart of the admin form only.
   * Null when the Market configures no commission.
   */
  readonly provisionalTaxRateBps: number | null;
  /** The example order of the referral cost check; null when the Market gives none. */
  readonly referralOrderMargin: OrderMargin | null;
}

/** The settings with the limits in force: what an admin set, else the value of the Market file. */
export interface PromotionsSettings extends PromotionsConfig {
  readonly limitsApplied: true;
}

export interface PromotionsPolicy {
  /** Null when the Market has no promotions settings: promotions are unavailable (fail closed). */
  settings(market: MarketContext): PromotionsConfig | null;
  /**
   * The same with the limits in force. Opens a unit of its own, so never call it inside one; a failed
   * read throws, as a discount is never counted on a guess.
   */
  inForce(market: MarketContext): Promise<PromotionsSettings | null>;
  /**
   * What the tax adviser's answers open for the platform's money. Ask it before a unit.
   * Throws when it cannot be read.
   */
  openTopics(context: CallContext): Promise<ReadonlySet<PromotionTaxTopic>>;
}

export const PROMOTIONS_POLICY = Symbol('PROMOTIONS_POLICY');
