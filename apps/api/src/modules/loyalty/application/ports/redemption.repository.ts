import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { Redemption, TakenBefore } from '../../domain/redemption';

/** Whether points can be turned into rewards. The highest version is the state now. */
export interface RedemptionSwitch {
  readonly version: number;
  readonly on: boolean;
}

/** A HELD redemption by its time; also the place to go on from. */
export interface DueRedemption {
  readonly id: Id<'LoyaltyRedemption'>;
  readonly checkAt: Temporal.Instant;
}

/**
 * What buyers turned points into, inside the caller's unit and scoped to its Market. Every write is
 * under the lock of the buyer's points account (`PointsRepository.lockAccount`).
 */
export interface RedemptionRepository {
  find(market: MarketContext, id: Id<'LoyaltyRedemption'>): Promise<Redemption | null>;
  findByKey(
    market: MarketContext,
    accountId: Id<'Account'>,
    requestKey: string,
  ): Promise<Redemption | null>;
  /** The newest of a buyer, newest first. */
  newest(
    market: MarketContext,
    accountId: Id<'Account'>,
    limit: number,
  ): Promise<readonly Redemption[]>;
  /** Every one of a buyer since an instant. */
  takenSince(
    market: MarketContext,
    accountId: Id<'Account'>,
    since: Temporal.Instant,
  ): Promise<readonly TakenBefore[]>;
  add(market: MarketContext, redemption: Redemption): Promise<void>;
  save(market: MarketContext, redemption: Redemption): Promise<void>;
  /** The HELD ones whose time has come after `after`, the longest waiting first. */
  due(
    market: MarketContext,
    now: Temporal.Instant,
    after: DueRedemption | null,
    limit: number,
  ): Promise<readonly DueRedemption[]>;
  /** Ends the HELD ones of a buyer who was erased. */
  endHeld(market: MarketContext, accountId: Id<'Account'>, now: Temporal.Instant): Promise<void>;
  /** On, as version 0, when no admin ever stopped it. */
  switchState(market: MarketContext): Promise<RedemptionSwitch>;
  /** False when another admin took this number. */
  setSwitch(
    market: MarketContext,
    next: RedemptionSwitch,
    by: Id<'Account'>,
    at: Temporal.Instant,
  ): Promise<boolean>;
}

export const REDEMPTION_REPOSITORY = Symbol('REDEMPTION_REPOSITORY');
