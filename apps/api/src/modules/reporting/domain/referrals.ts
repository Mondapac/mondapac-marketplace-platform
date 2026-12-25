import { MIN_COUNT_BASE, ratioBp } from './admin-kpi';
import type { RewardTotals } from './discount-cost';

/** Rewards given in a period. The money of 1 to 4 of them is held back (null). */
export interface RewardsGiven {
  readonly count: number;
  readonly amount: bigint | null;
}

/** `orders`: the paid orders behind the rewards, where one can bring several. */
const rewardsGiven = (count: number, amount: bigint, orders = count): RewardsGiven => ({
  count,
  amount: count > 0 && orders < MIN_COUNT_BASE ? null : amount,
});

/** What promotions tells of the invites of friends, with the coupons after refunds. */
export interface FriendCounts {
  readonly open: boolean;
  readonly invites: number;
  readonly firstOrders: number;
  /** Null while promotions are off. */
  readonly held: number | null;
  readonly credits: { readonly count: number; readonly amount: bigint };
  readonly coupons: { readonly uses: number; readonly amount: bigint };
}

/**
 * How friends invited by buyers did (marketing plan PR 3.10). `off`: no real program takes invites
 * and nothing is left to tell, so there is no card.
 */
export type FriendReferrals =
  | { readonly status: 'off' }
  | {
      readonly status: 'available';
      /** Friends who joined by an invite in the period. */
      readonly invites: number;
      /** Of them, those with a delivered first order large enough for the reward by now. */
      readonly firstOrders: number;
      /** Basis points; null below five invites. */
      readonly firstOrdersBp: number | null;
      /**
       * Store credits given in the period and invite coupons used in its paid orders, to both sides.
       * Null while no program runs and none was given.
       */
      readonly rewards: RewardsGiven | null;
      /** Now; null while promotions are off. */
      readonly held: number | null;
      /** False while the older uses are being read: a refunded coupon is then still in `rewards`. */
      readonly refundsCounted: boolean;
    };

export function friendReferralsOf(
  { open, invites, firstOrders, held, credits, coupons }: FriendCounts,
  refundsCounted: boolean,
): FriendReferrals {
  const given = credits.count + coupons.uses;
  if (!open && invites === 0 && (held ?? 0) === 0 && given === 0) return { status: 'off' };
  return {
    status: 'available',
    invites,
    firstOrders,
    firstOrdersBp: invites < MIN_COUNT_BASE ? null : ratioBp(firstOrders, invites),
    rewards: !open && given === 0 ? null : rewardsGiven(given, credits.amount + coupons.amount),
    held,
    refundsCounted: refundsCounted || coupons.uses === 0,
  };
}

/** What marketing tells of the shops that shops brought. */
export interface ShopCounts {
  readonly open: boolean;
  readonly goal: {
    readonly amount: bigint;
    readonly currency: string;
    readonly days: number;
  } | null;
  readonly joined: number;
  readonly reached: number;
  readonly held: number;
}

/** How shops referred by shops did; `off` as for {@link FriendReferrals}. */
export type ShopReferrals =
  | { readonly status: 'off' }
  | (Omit<ShopCounts, 'open'> & {
      readonly status: 'available';
      /**
       * Commission not taken, by seller order: the row `seller-referral` of the marketing cost. Null
       * while the Market gives no such rewards and the period has none.
       */
      readonly rewards: RewardsGiven | null;
    });

export function shopReferralsOf(
  { open, ...counts }: ShopCounts,
  rewards: RewardTotals,
): ShopReferrals {
  const { joined, reached, held } = counts;
  if (!open && joined === 0 && reached === 0 && held === 0 && rewards.uses === 0) {
    return { status: 'off' };
  }
  return {
    status: 'available',
    ...counts,
    rewards:
      !rewards.allowed && rewards.uses === 0
        ? null
        : rewardsGiven(rewards.uses, rewards.amount, rewards.orders),
  };
}
