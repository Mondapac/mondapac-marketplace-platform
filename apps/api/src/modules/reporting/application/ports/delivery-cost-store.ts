import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { DeliveryCost, DeliveryCostSource } from '../../domain/delivery-cost';
import type { MarketDay } from '../../domain/facts';

/** One row of `reporting.delivery_costs`: what the owners reported and what follows from it. */
export interface DeliveryCostFact {
  readonly source: DeliveryCostSource;
  readonly cost: DeliveryCost;
  readonly paidDay: MarketDay;
  /** Taken before the first owner was read: a later read never loses to an earlier one. */
  readonly readAt: Temporal.Instant;
}

/**
 * The delivery cost facts (table `reporting.delivery_costs`). Every method runs inside the caller's
 * unit and is scoped to its Market.
 */
export interface DeliveryCostStore {
  /**
   * Writes each fact over the stored one, unless that one was read later: a worker that was slow
   * between its read and its write never puts old figures back. The delivery's region is kept once
   * known, and taken from reporting's own seller order when the owners can no longer tell it.
   * Throws `ReportingFactConflict` when a stored fact names another order, seller, currency or
   * payment time.
   */
  put(market: MarketContext, facts: readonly DeliveryCostFact[]): Promise<void>;
  /** The seller orders of one order that have a fact, by id. */
  ofOrder(market: MarketContext, orderId: Id<'Order'>): Promise<readonly Id<'SellerOrder'>[]>;
  /** The seller orders whose cost is not settled, by id after `after`, at most `limit`. */
  unsettled(
    market: MarketContext,
    after: string | null,
    limit: number,
  ): Promise<readonly Id<'SellerOrder'>[]>;
}

export const DELIVERY_COST_STORE = Symbol('reporting.DeliveryCostStore');
