import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { BlockReason } from '../../domain/payout';

/** Where one seller is in the payout schedule, and the seller's money lock. */
export interface PayoutCursor {
  readonly sellerId: Id<'Seller'>;
  /** The last slot a payout (or a decision not to pay) answered; only moves forward. */
  readonly lastSlotAt: Temporal.Instant;
  /** The next instant the run looks at this seller; null until it has worked one out. */
  readonly nextSlotAt: Temporal.Instant | null;
  readonly zone: string | null;
  /** Why the last evaluation did not pay; null when nothing blocked. */
  readonly blockReason: BlockReason | null;
  readonly evaluatedAt: Temporal.Instant | null;
  readonly updatedAt: Temporal.Instant;
  /** One more with every lock: a caller that read the cursor before sees that somebody was there. */
  readonly version: number;
}

/** What a run writes back; `lastSlotAt` may only grow. */
export interface CursorUpdate {
  readonly lastSlotAt: Temporal.Instant;
  readonly nextSlotAt: Temporal.Instant | null;
  readonly zone: string | null;
  readonly blockReason: BlockReason | null;
  readonly evaluatedAt: Temporal.Instant;
}

/**
 * The payout schedule cursors of one Market (`commission_payouts.payout_schedule_cursors`), one
 * row per seller. Every unit that moves a seller's money locks this row first.
 */
export interface PayoutCursorRepository {
  /** Creates the seller's cursor at `now` unless it exists (the first anchor); nothing is due before it. */
  ensure(market: MarketContext, sellerId: Id<'Seller'>, now: Temporal.Instant): Promise<void>;

  /**
   * Takes the row lock (a version bump) and answers the cursor, or null when the seller has none.
   * The lock lasts until the unit ends.
   */
  lock(market: MarketContext, sellerId: Id<'Seller'>): Promise<PayoutCursor | null>;

  /**
   * The same row lock without the version bump, for a unit that moves no money: a payout run that read
   * the cursor before goes on when this unit ends. False when the seller has no cursor.
   */
  hold(market: MarketContext, sellerId: Id<'Seller'>): Promise<boolean>;

  find(market: MarketContext, sellerId: Id<'Seller'>): Promise<PayoutCursor | null>;

  /** Writes the update to the cursor the unit holds the lock of. */
  save(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    update: CursorUpdate,
    now: Temporal.Instant,
  ): Promise<void>;

  /**
   * Sellers due at `now`: a slot reached, the earliest first; then those whose slot is not known,
   * never worked out or not since `staleBefore`.
   */
  listDue(
    market: MarketContext,
    now: Temporal.Instant,
    staleBefore: Temporal.Instant,
    limit: number,
  ): Promise<readonly PayoutCursor[]>;

  /**
   * Other payout days or another time start at `startsAt`, for one seller or (null) the whole Market:
   * nobody is looked at later than that. Takes the lock of each cursor first, so a run that worked out a
   * slot from the schedule before finds its cursor moved and writes nothing.
   */
  lookAgainAt(
    market: MarketContext,
    sellerId: Id<'Seller'> | null,
    startsAt: Temporal.Instant,
    now: Temporal.Instant,
  ): Promise<void>;
}

export const PAYOUT_CURSOR_REPOSITORY = Symbol('PAYOUT_CURSOR_REPOSITORY');
