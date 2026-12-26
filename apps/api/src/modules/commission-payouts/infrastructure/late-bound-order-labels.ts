import type { CallContext } from '@mondapac/shared-kernel';
import type { OrderLabels, OrderLabelsAnswer } from '../application/ports/order-labels';

/**
 * {@link OrderLabels} until `CommissionPayoutsDisputesModule` binds ordering's at start (ordering
 * imports this module): no labels, and a search by reference that fails.
 */
export class LateBoundOrderLabels implements OrderLabels {
  #bound: OrderLabels | null = null;

  bind(labels: OrderLabels): void {
    this.#bound = labels;
  }

  labelsOf(
    context: CallContext,
    ids: Parameters<OrderLabels['labelsOf']>[1],
  ): Promise<OrderLabelsAnswer> {
    return this.#bound === null
      ? Promise.resolve({ orders: new Map(), sellerOrders: new Map() })
      : this.#bound.labelsOf(context, ids);
  }

  orderOf(context: CallContext, reference: string) {
    return this.#bound === null
      ? Promise.reject(new Error('commission-payouts.order-labels: not bound'))
      : this.#bound.orderOf(context, reference);
  }
}
