import { Logger } from '@nestjs/common';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import { MAX_ORDER_LABELS, type OrderingOrderLabelsFacade } from '../../ordering';
import type {
  OrderLabels,
  OrderLabelsAnswer,
  OrderOfReference,
  SellerOrderLabel,
} from '../application/ports/order-labels';

/** {@link OrderLabels} on ordering's order labels, under the admin's own context. */
export class OrderingOrderLabels implements OrderLabels {
  readonly #logger = new Logger('CommissionPayoutsOrderLabels');

  constructor(private readonly ordering: OrderingOrderLabelsFacade) {}

  async labelsOf(
    context: CallContext,
    ids: Parameters<OrderLabels['labelsOf']>[1],
  ): Promise<OrderLabelsAnswer> {
    const orderIds = [...new Set(ids.orderIds)];
    const sellerOrderIds = [...new Set(ids.sellerOrderIds)];
    const orders = new Map<string, string>();
    const sellerOrders = new Map<string, SellerOrderLabel>();
    try {
      const most = Math.max(orderIds.length, sellerOrderIds.length);
      for (let at = 0; at < most; at += MAX_ORDER_LABELS) {
        const answer = await this.ordering.orderLabels(context, {
          orderIds: orderIds.slice(at, at + MAX_ORDER_LABELS),
          sellerOrderIds: sellerOrderIds.slice(at, at + MAX_ORDER_LABELS),
        });
        if (!answer.ok) {
          // No key: the ids are shown. Anything else is a fault someone should see.
          if (answer.error.code !== 'access.denied') this.#warn(context, answer.error.code);
          break;
        }
        for (const [id, reference] of answer.value.orders) orders.set(id, reference);
        for (const [id, label] of answer.value.sellerOrders) sellerOrders.set(id, label);
      }
    } catch (error) {
      this.#warn(context, error instanceof Error ? error.name : 'unknown');
    }
    return { orders, sellerOrders };
  }

  async orderOf(context: CallContext, reference: string): Promise<OrderOfReference> {
    const answer = await this.ordering.orderOfReference(context, { reference });
    if (answer.ok) {
      const orderId: Id<'Order'> | null = answer.value;
      return orderId === null ? { kind: 'unknown' } : { kind: 'found', orderId };
    }
    const { code } = answer.error;
    if (code === 'access.denied') return { kind: 'not-allowed' };
    if (code === 'validation.failed') return { kind: 'not-reference' };
    // The check itself could not be made: a fault, not the admin's text.
    throw new Error(`commission-payouts.order-labels: ${code}`);
  }

  #warn(context: CallContext, error: string): void {
    this.#logger.warn({
      msg: 'commission-payouts.order-labels-unavailable',
      error,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
  }
}
