import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type {
  CommissionReward,
  RewardCloseReason,
  RewardEntry,
  RewardHoldStatus,
  RewardSourceKind,
} from '../../domain/commission-reward';

export interface RewardSource {
  readonly kind: RewardSourceKind;
  readonly id: Id;
}

/** The rewards one seller order holds. */
export interface RewardHold {
  readonly sellerOrderId: Id<'SellerOrder'>;
  readonly sellerId: Id<'Seller'>;
  readonly orderId: Id<'Order'>;
  readonly status: RewardHoldStatus;
  readonly heldAt: Temporal.Instant;
}

/**
 * The commission rewards of one Market (marketing plan PR 3.6). Every unit that changes one takes its
 * locks in one order: the source, the sellers' lower rates by seller id, the holds by seller order id,
 * the rewards by id. What it decides from (the entries, the ledger) is read after the locks.
 */
export interface CommissionRewardRepository {
  /** Creates the source's row when it has none, and locks it until the unit ends. */
  lockSource(
    market: MarketContext,
    source: RewardSource,
    now: Temporal.Instant,
  ): Promise<{ readonly closed: boolean }>;
  closeSource(
    market: MarketContext,
    source: RewardSource,
    reason: RewardCloseReason,
    now: Temporal.Instant,
  ): Promise<void>;
  bySource(market: MarketContext, source: RewardSource): Promise<readonly CommissionReward[]>;
  /** The rewards of one seller that these sources of a kind gave it, by id. */
  ofSeller(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    kind: RewardSourceKind,
    sourceIds: readonly Id[],
  ): Promise<readonly CommissionReward[]>;
  /**
   * Locks the lower-rate periods of these sellers, by id, until the unit ends: the next period of a
   * seller is decided by one grant at a time.
   */
  lockRates(market: MarketContext, sellerIds: readonly Id<'Seller'>[]): Promise<void>;
  /** The end of the seller's last lower-rate period that is not cancelled. */
  lastRateEnd(market: MarketContext, sellerId: Id<'Seller'>): Promise<Temporal.Instant | null>;
  /** A lower rate needs {@link lockRates} first: the database refuses a period that overlaps another. */
  insert(market: MarketContext, rewards: readonly CommissionReward[]): Promise<void>;
  cancel(
    market: MarketContext,
    rewardIds: readonly Id<'CommissionReward'>[],
    now: Temporal.Instant,
  ): Promise<void>;

  /** The rewards of these sellers whose time is now and that are not cancelled. */
  liveOf(
    market: MarketContext,
    sellerIds: readonly Id<'Seller'>[],
    now: Temporal.Instant,
  ): Promise<readonly CommissionReward[]>;
  /** Locks these rewards, by id, until the unit ends, and reads them afresh. */
  lock(
    market: MarketContext,
    rewardIds: readonly Id<'CommissionReward'>[],
  ): Promise<readonly CommissionReward[]>;

  /** Writes a `HELD` row for each seller order; false when any of them has a row already. */
  openHolds(
    market: MarketContext,
    holds: readonly Pick<RewardHold, 'sellerOrderId' | 'sellerId' | 'orderId'>[],
    now: Temporal.Instant,
  ): Promise<boolean>;
  /** Locks the holds of these seller orders, by id, until the unit ends, and reads them afresh. */
  lockHolds(
    market: MarketContext,
    sellerOrderIds: readonly Id<'SellerOrder'>[],
  ): Promise<readonly RewardHold[]>;
  holdsOf(market: MarketContext, orderId: Id<'Order'>): Promise<readonly RewardHold[]>;
  settleHold(
    market: MarketContext,
    sellerOrderId: Id<'SellerOrder'>,
    status: Exclude<RewardHoldStatus, 'HELD'>,
    now: Temporal.Instant,
  ): Promise<void>;
  /** Orders, by id, with a hold still `HELD` that was made before `before`. */
  ordersStillHeld(
    market: MarketContext,
    query: {
      readonly before: Temporal.Instant;
      readonly after: Id<'Order'> | null;
      readonly limit: number;
    },
  ): Promise<readonly Id<'Order'>[]>;

  entriesOf(
    market: MarketContext,
    sellerOrderIds: readonly Id<'SellerOrder'>[],
  ): Promise<readonly RewardEntry[]>;
  /** Inserts the entries and moves what each reward has given, in one step. */
  move(market: MarketContext, entries: readonly RewardEntry[]): Promise<void>;
}

export const COMMISSION_REWARD_REPOSITORY = Symbol('COMMISSION_REWARD_REPOSITORY');
