import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { CountedOrder } from '../../domain/counting/counted-order';
import type { CountingWindow } from '../../domain/counting/purchase-totals';
import type { DeliveredPurchasesCursor } from './delivered-purchases';

/** Where the walk over the Market's delivered seller orders stands (one row per Market). */
export interface CountingSweep {
  readonly startedAt: Temporal.Instant;
  /** The walk covers `from <= deliveredAt < to`. */
  readonly from: Temporal.Instant;
  readonly to: Temporal.Instant;
  /** The last seller order done; null before the first page. */
  readonly after: DeliveredPurchasesCursor | null;
  /** Null while there are pages left. */
  readonly finishedAt: Temporal.Instant | null;
}

/** `memberships.club_counted_orders` and `club_counting_sweeps`. Every call runs inside a unit. */
export interface CountedOrdersRepository {
  findMany(
    market: MarketContext,
    sellerOrderIds: readonly Id<'SellerOrder'>[],
  ): Promise<readonly CountedOrder[]>;
  /** Adds the rows that are not there; one that is there stays as it is. Answers how many were new. */
  addMissing(
    market: MarketContext,
    rows: readonly CountedOrder[],
    now: Temporal.Instant,
  ): Promise<number>;
  /**
   * Raises the refunded amounts of a stored row. Never lowers one: two events of one seller order
   * may be handled at once, and the one that read the orders first must not undo the other.
   */
  raiseRefunds(market: MarketContext, row: CountedOrder, now: Temporal.Instant): Promise<boolean>;
  /** Every row of the accounts; answers how many went. */
  removeAllOf(market: MarketContext, accountIds: readonly Id<'Account'>[]): Promise<number>;
  /** Every counted part of the buyer's orders that have at least one part in the window. */
  ofOrdersInWindow(
    market: MarketContext,
    accountId: Id<'Account'>,
    window: CountingWindow,
  ): Promise<readonly CountedOrder[]>;

  sweep(market: MarketContext): Promise<CountingSweep | null>;
  /** Starts a sweep in place of `previous`; false when another run started one meanwhile. */
  startSweep(
    market: MarketContext,
    sweep: CountingSweep,
    previous: CountingSweep | null,
  ): Promise<boolean>;
  /** Moves the sweep on; false when another run started a newer one. */
  advanceSweep(market: MarketContext, sweep: CountingSweep): Promise<boolean>;
}

export const COUNTED_ORDERS_REPOSITORY = Symbol('COUNTED_ORDERS_REPOSITORY');
