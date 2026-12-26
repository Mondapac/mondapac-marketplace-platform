import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { ActivityAward, LiveAward } from '../../domain/activities';

/**
 * The points of activities and missions (marketing PR 6.5), inside the caller's unit and scoped to its
 * Market. Every write is made under the lock of the buyer's account; the budget of a month is taken
 * last, as all buyers share its row.
 */
export interface ActivityRepository {
  /** A buyer's awards that are not ENDED: those of a month, and any for one of these subjects. */
  live(
    market: MarketContext,
    accountId: Id<'Account'>,
    month: string,
    subjects: readonly string[],
  ): Promise<readonly LiveAward[]>;
  /** The awards that are not ENDED and rest on an order, or on the shops of a month. */
  restingOn(
    market: MarketContext,
    accountId: Id<'Account'>,
    orderId: Id<'Order'>,
    month: string | null,
  ): Promise<readonly ActivityAward[]>;
  add(market: MarketContext, awards: readonly ActivityAward[]): Promise<void>;
  /** Writes `state` and `settledAt`. */
  save(market: MarketContext, award: ActivityAward): Promise<void>;
  /** Ends the waiting awards of an account that closes, and answers them. */
  endWaiting(
    market: MarketContext,
    accountId: Id<'Account'>,
    now: Temporal.Instant,
  ): Promise<readonly Pick<ActivityAward, 'month' | 'points'>[]>;
  /** Takes points from what the Market gives in a month; false when they are not in it any more. */
  takeBudget(
    market: MarketContext,
    month: string,
    points: number,
    budget: number,
  ): Promise<boolean>;
  returnBudget(market: MarketContext, month: string, points: number): Promise<void>;
  /** What the Market gave in a month so far. */
  givenIn(market: MarketContext, month: string): Promise<number>;
}

export const ACTIVITY_REPOSITORY = Symbol('ACTIVITY_REPOSITORY');
