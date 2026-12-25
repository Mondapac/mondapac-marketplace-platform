import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { RewardHistoryPoint } from '../../domain/reward-history';

/** A code or coupon that took something off a paid order. */
export interface CouponUse {
  readonly id: string;
  readonly orderId: Id<'Order'>;
  readonly discountMinor: bigint;
  readonly at: Temporal.Instant;
}

export type CreditOrigin = 'cashback' | 'invite';

/** What promotions knows of one customer's reward history. Runs in the caller's unit. */
export interface RewardHistoryReader {
  /** Newest first, older than `after`; never one of a promotion in test mode. */
  couponUses(
    market: MarketContext,
    customerAccountId: Id<'Account'>,
    limit: number,
    after: RewardHistoryPoint | null,
  ): Promise<readonly CouponUse[]>;
  /** Where the customer's credits of these wallet entries came from; an unknown one is absent. */
  originsOf(
    market: MarketContext,
    customerAccountId: Id<'Account'>,
    walletJournalIds: readonly string[],
  ): Promise<ReadonlyMap<string, CreditOrigin>>;
}

export const REWARD_HISTORY_READER = Symbol('PROMOTIONS_REWARD_HISTORY_READER');
