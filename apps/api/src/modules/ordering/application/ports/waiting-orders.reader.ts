import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { CounterOrderRecord } from '../../domain/counter-orders';
import type { WaitingOrdersOfMethod } from '../../domain/waiting-orders';

export const WAITING_ORDERS_READER = Symbol('ORDERING_WAITING_ORDERS_READER');

/** The seller's paid orders waiting for its answer, read by every open seller panel. */
export interface WaitingOrdersReader {
  /**
   * The seller's waiting orders per delivery method, at most one row each. An order whose deadline
   * is at or before `now` is left out: the platform cancels it on its next check.
   */
  ofSeller(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    now: Temporal.Instant,
  ): Promise<readonly WaitingOrdersOfMethod[]>;
  /**
   * The same orders for the Counter screen, the nearest deadline first (those without one last,
   * the oldest payment first), at most `limit`, with the count of all of them.
   */
  counterOf(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    now: Temporal.Instant,
    limit: number,
  ): Promise<{ readonly waiting: number; readonly orders: readonly CounterOrderRecord[] }>;
}
