// The limits of promotions, rewards and coupons an admin changes under Settings > Promotion rules
// (commission, payouts and money settings, PR 7). Money is minor units of the Market currency, shares
// are basis points. `min` and `max` are the hard limits: limit_versions_amount_check holds the same
// numbers, so a change here needs a migration.

export const PROMOTION_LIMIT_NAMES = [
  'line-discount-cap',
  'seller-max-discount',
  'approval-above-discount',
  'new-seller-days',
  'referral-max-reward',
  'referral-max-friends',
  'referral-days',
  'payment-fee-rate',
  'payment-fee-fixed',
  'cashback-max-rate',
  'cashback-max-amount',
  'cashback-seller-min-rate',
  'apology-per-order',
  'staff-month',
  'gift-per-customer-month',
] as const;
export type PromotionLimit = (typeof PROMOTION_LIMIT_NAMES)[number];

type Unit = 'money' | 'days' | 'bps' | 'count';
const limit = (
  setting: PromotionLimit,
  unit: Unit,
  min: bigint,
  max: bigint,
  waits: 'raise' | 'lower' | 'none' = 'raise',
  secondAdmin = false,
) => ({ setting, unit, min, max, waits, secondAdmin }) as const;

export const PROMOTION_LIMITS = [
  // All discounts together on one line: some of the price always stays.
  limit('line-discount-cap', 'bps', 1_000n, 9_000n),
  limit('seller-max-discount', 'bps', 500n, 9_000n),
  // Above it a discount of a seller waits for an admin, and so does all a new seller starts.
  limit('approval-above-discount', 'bps', 500n, 9_000n),
  limit('new-seller-days', 'days', 7n, 365n, 'lower'),
  limit('referral-max-reward', 'money', 100n, 10_000n),
  limit('referral-max-friends', 'count', 1n, 100n),
  limit('referral-days', 'days', 1n, 90n),
  // What the card payment of an order costs, for the cost check of a referral: too low hides a loss.
  limit('payment-fee-rate', 'bps', 0n, 1_000n, 'lower'),
  limit('payment-fee-fixed', 'money', 0n, 500n, 'lower'),
  limit('cashback-max-rate', 'bps', 100n, 3_000n),
  limit('cashback-max-amount', 'money', 100n, 20_000n),
  limit('cashback-seller-min-rate', 'bps', 0n, 1_000n, 'none'),
  // What an admin gives without a second one: raising these needs that second one too.
  limit('apology-per-order', 'money', 0n, 10_000n, 'raise', true),
  limit('staff-month', 'money', 0n, 100_000n, 'raise', true),
  limit('gift-per-customer-month', 'money', 0n, 10_000n, 'raise', true),
];

/**
 * Two rules, now and after every change that waits. The least cashback of a seller stays at or below the
 * most. The discount that needs approval is set below the seller's maximum, or no discount would be
 * reviewed any more; lowering that maximum is never held up by it.
 */
export function promotionLimitConflict(
  setting: PromotionLimit,
  amount: bigint,
  others: (setting: PromotionLimit) => readonly bigint[],
): 'order' | null {
  const crossed =
    (setting === 'approval-above-discount' &&
      others('seller-max-discount').some((most) => amount >= most)) ||
    (setting === 'cashback-seller-min-rate' &&
      others('cashback-max-rate').some((most) => amount > most)) ||
    (setting === 'cashback-max-rate' &&
      others('cashback-seller-min-rate').some((least) => amount < least));
  return crossed ? 'order' : null;
}
