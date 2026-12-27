import type { CallContext, Temporal } from '@mondapac/shared-kernel';

/**
 * How many paid orders of the Market were placed in some half-open spans of time, for the admin who
 * prepares a change of Mondapac's own registration (ADR-0073 decisions 2.7 and 6.1). `tax` declares it
 * and `ordering` answers it, bound at start by a module of its own, because ordering imports tax. Null
 * when it cannot be said: nothing is then prepared. Never inside a unit.
 */
export interface PlacedOrders {
  countIn(
    context: CallContext,
    spans: readonly { readonly from: Temporal.Instant; readonly to: Temporal.Instant }[],
  ): Promise<number | null>;
}

/** What `tax` holds: no number until it is bound. */
export class LateBoundPlacedOrders implements PlacedOrders {
  #bound: PlacedOrders | null = null;

  bind(orders: PlacedOrders): void {
    this.#bound = orders;
  }

  countIn(...args: Parameters<PlacedOrders['countIn']>): Promise<number | null> {
    return this.#bound === null ? Promise.resolve(null) : this.#bound.countIn(...args);
  }
}

export const TAX_PLACED_ORDERS = Symbol('TAX_PLACED_ORDERS');
