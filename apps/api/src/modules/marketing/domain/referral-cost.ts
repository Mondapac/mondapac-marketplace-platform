import type { ReferralRateReward, SellerReferralTerms } from './seller-referral';

// What one shop referral can cost Mondapac at most, against what the goal's sales leave it (the cost
// check of the terms, R17 of the marketing plan). A warning for the admin, never a limit. Pure.

/** What an order leaves the platform (Market config `promotions.referral.costCheck`). */
export interface OrderMargin {
  readonly exampleOrderMinor: bigint;
  readonly paymentFeeBps: number;
  readonly paymentFeeFixedMinor: bigint;
  /** The tax the Market's prices hold, which no commission is taken on; 0 when they hold none. */
  readonly includedTaxBps: number;
}

export const SHOP_REFERRAL_COST_PARTS = [
  'REFERRER_RATE',
  'REFERRER_AMOUNT',
  'SHOP_RATE',
  'SHOP_AMOUNT',
] as const;
export type ShopReferralCostPart = (typeof SHOP_REFERRAL_COST_PARTS)[number];

export const SHOP_REFERRAL_COST_FINDINGS = [
  /** Nobody gets anything. */
  'NO_REWARD',
  /** A lower rate without a limit on what it saves: no one can say what it costs. */
  'NO_LIMIT',
  /** A rate that is not below the Market's normal one gives nothing. */
  'RATE_NOT_LOWER',
  /** The most it can cost is more than the goal's sales leave. */
  'MORE_THAN_LEFT',
  /** The new shop's lower rate also costs when the shop never reaches the goal. */
  'BEFORE_GOAL',
] as const;
export type ShopReferralCostFinding = (typeof SHOP_REFERRAL_COST_FINDINGS)[number];

/** What the check leaves out, always; the page must say so. */
export const SHOP_REFERRAL_COST_LEFT_OUT = ['FREE_DELIVERY'] as const;

export interface ShopReferralCost {
  /** The parts that cost something; null is no limit. */
  readonly lines: readonly {
    readonly part: ShopReferralCostPart;
    readonly mostMinor: bigint | null;
  }[];
  /** The most one referral can cost; null when a part has no limit. */
  readonly totalMinor: bigint | null;
  /**
   * What the goal's sales leave: the normal commission less the card fees of example orders, before
   * free delivery. As if every sale were taxed, so tax-free goods leave more. Can be below zero. Null when the Market does not say what an order leaves.
   */
  readonly leftMinor: bigint | null;
  readonly findings: readonly ShopReferralCostFinding[];
}

const share = (amount: bigint, bps: number): bigint => (amount * BigInt(bps) + 5000n) / 10000n;

export function shopReferralCost(
  terms: Pick<SellerReferralTerms, 'goalMinor' | 'referrer' | 'shop' | 'shopRateStart'>,
  commissionRateBps: number,
  margin: OrderMargin | null,
): ShopReferralCost {
  const { goalMinor, referrer, shop } = terms;
  const lowers = (rate: ReferralRateReward | null): rate is ReferralRateReward =>
    rate !== null && rate.rateBps < commissionRateBps;

  const lines: { part: ShopReferralCostPart; mostMinor: bigint | null }[] = [];
  if (lowers(referrer.rate)) {
    lines.push({ part: 'REFERRER_RATE', mostMinor: referrer.rate.capMinor });
  }
  if (referrer.amount) {
    lines.push({ part: 'REFERRER_AMOUNT', mostMinor: referrer.amount.amountMinor });
  }
  if (lowers(shop.rate)) lines.push({ part: 'SHOP_RATE', mostMinor: shop.rate.capMinor });
  if (shop.amount) lines.push({ part: 'SHOP_AMOUNT', mostMinor: shop.amount.amountMinor });

  const totalMinor = lines.reduce<bigint | null>(
    (sum, { mostMinor }) => (sum === null || mostMinor === null ? null : sum + mostMinor),
    0n,
  );
  let leftMinor: bigint | null = null;
  if (margin !== null && margin.exampleOrderMinor > 0n) {
    const orders = (goalMinor + margin.exampleOrderMinor - 1n) / margin.exampleOrderMinor;
    const taxed = 10_000n + BigInt(margin.includedTaxBps);
    const base = (goalMinor * 10_000n * 2n + taxed) / (taxed * 2n);
    leftMinor =
      share(base, commissionRateBps) -
      share(goalMinor, margin.paymentFeeBps) -
      orders * margin.paymentFeeFixedMinor;
  }

  const found: Readonly<Record<ShopReferralCostFinding, boolean>> = {
    NO_REWARD: lines.length === 0,
    NO_LIMIT: totalMinor === null,
    RATE_NOT_LOWER: [referrer.rate, shop.rate].some((rate) => rate !== null && !lowers(rate)),
    MORE_THAN_LEFT: totalMinor !== null && leftMinor !== null && totalMinor > leftMinor,
    BEFORE_GOAL: terms.shopRateStart === 'APPROVAL' && lowers(shop.rate),
  };
  return {
    lines,
    totalMinor,
    leftMinor,
    findings: SHOP_REFERRAL_COST_FINDINGS.filter((finding) => found[finding]),
  };
}
