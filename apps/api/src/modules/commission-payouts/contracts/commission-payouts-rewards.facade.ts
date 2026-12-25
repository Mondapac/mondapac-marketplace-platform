import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';
import type { RewardCloseReason, RewardSourceKind } from '../domain/commission-reward';

/** What earned the rewards; every reward of it is given, repeated and closed under this name. */
export interface CommissionRewardSource {
  readonly kind: RewardSourceKind;
  /** The id of what earned them in the module that decided it (marketing's referral). */
  readonly id: Id;
}

/** One reward of a source; its time starts when it is given. */
export type CommissionRewardGrant =
  | {
      readonly part: 'REFERRER_RATE' | 'SHOP_RATE';
      readonly sellerId: Id<'Seller'>;
      readonly rateBps: number;
      readonly months: number;
      /** The most it saves in all; null: no limit. */
      readonly capMinor: bigint | null;
    }
  | {
      readonly part: 'REFERRER_AMOUNT' | 'SHOP_AMOUNT';
      readonly sellerId: Id<'Seller'>;
      readonly amountMinor: bigint;
      readonly months: number;
    };

/** One seller order of a stored order, with what its quote took off each line's commission. */
export interface RewardedSellerOrder {
  readonly sellerOrderId: Id<'SellerOrder'>;
  readonly sellerId: Id<'Seller'>;
  readonly lines: readonly {
    readonly orderLineId: Id<'OrderLine'>;
    /** What the seller is paid for the line before commission, as the ledger will be told. */
    readonly lineAmount: bigint;
    readonly taxInclusive: boolean;
    /** The line's own tax rate; null: a line placed before it was frozen (the ledger's rule). */
    readonly taxRateBps: number | null;
    readonly commissionRateBps: number;
    readonly quotedReward: bigint;
  }[];
}

export interface CommissionRewardsRequest {
  readonly orderId: Id<'Order'>;
  readonly sellerOrders: readonly RewardedSellerOrder[];
}

export interface HeldCommissionRewards {
  /** What is held in all; less than quoted when another order used a part since. */
  readonly heldMinor: bigint;
}

/** A reward as the shop that has it is told. */
export interface OwnCommissionReward {
  /** The source that gave it ({@link CommissionRewardSource.id}). */
  readonly sourceId: Id;
  readonly kind: 'RATE' | 'AMOUNT';
  /** `RATE` only. */
  readonly rateBps: number | null;
  /** The most it takes off in all; null: no limit. */
  readonly capMinor: bigint | null;
  /** Taken off the commission so far, with what orders being paid hold. */
  readonly usedMinor: bigint;
  readonly currency: string;
  readonly startsAt: Temporal.Instant;
  readonly endsAt: Temporal.Instant;
}

export type CommissionRewardsFailure =
  | AccessDenied
  | { readonly code: 'validation.failed' }
  | { readonly code: 'commission-payouts.rate-unavailable' }
  /** The Market's tax answer is still open, so nobody is given a reward yet: ask again later. */
  | { readonly code: 'commission-payouts.rewards-off' }
  /** The source was closed: it never gives a reward again. */
  | { readonly code: 'commission-payouts.reward-source-closed' };

/**
 * Commission rewards (marketing plan PR 3.6). What is left of a shop's rewards comes with its rate
 * (`commissionRates`). No route reaches any of these methods, and none may be called inside a unit.
 */
export interface CommissionPayoutsRewardsFacade {
  /** Rule `system`. Gives the parts not given yet; safe to repeat, also after a crash. */
  grantCommissionRewards(
    context: CallContext,
    request: {
      readonly source: CommissionRewardSource;
      readonly grants: readonly CommissionRewardGrant[];
    },
  ): Promise<Result<'granted', CommissionRewardsFailure>>;
  /**
   * Rule `system`. Cancels what is left of the source's rewards and closes it for good, also before
   * anything was given: a later grant is refused. What orders hold or used stays as it is.
   */
  closeCommissionRewards(
    context: CallContext,
    request: { readonly source: CommissionRewardSource; readonly reason: RewardCloseReason },
  ): Promise<Result<'closed', CommissionRewardsFailure>>;

  /**
   * The signed-in seller only, as itself: the rewards its own shop has from these sources (at most
   * {@link MAX_OWN_REWARD_SOURCES}), without the cancelled ones. A source that rewarded another shop
   * answers nothing of it.
   */
  ownCommissionRewards(
    context: CallContext,
    query: { readonly kind: RewardSourceKind; readonly sourceIds: readonly Id[] },
  ): Promise<Result<readonly OwnCommissionReward[], CommissionRewardsFailure>>;

  /** The signed-in customer at checkout only, once their order is stored; safe to repeat. */
  holdCommissionRewards(
    context: CallContext,
    request: CommissionRewardsRequest,
  ): Promise<Result<HeldCommissionRewards, CommissionRewardsFailure>>;
  /** Rule `system`. Orders, by id, that still hold something since before `before`. */
  staleRewardHolds(
    context: CallContext,
    query: {
      readonly before: Temporal.Instant;
      readonly limit: number;
      readonly after?: Id<'Order'>;
    },
  ): Promise<Result<readonly Id<'Order'>[], CommissionRewardsFailure>>;
  /**
   * Rule `system`. Gives back what the order holds: all of it when the order was cancelled; when it
   * was confirmed, only what came too late for the ledger.
   */
  settleRewardHolds(
    context: CallContext,
    request: { readonly orderId: Id<'Order'>; readonly outcome: 'cancelled' | 'confirmed' },
  ): Promise<Result<'released' | 'nothing', CommissionRewardsFailure>>;
}

export const MAX_OWN_REWARD_SOURCES = 200;

/** Nest token of the {@link CommissionPayoutsRewardsFacade}, exported by the module. */
export const COMMISSION_PAYOUTS_REWARDS_FACADE = Symbol('COMMISSION_PAYOUTS_REWARDS_FACADE');
