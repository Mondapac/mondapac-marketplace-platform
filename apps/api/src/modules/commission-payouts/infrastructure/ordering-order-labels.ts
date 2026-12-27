import { Logger } from '@nestjs/common';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import { MAX_ORDER_LABELS, type OrderingOrderLabelsFacade } from '../../ordering';
import type {
  OrderLabels,
  OrderLabelsAnswer,
  OrderOfReference,
  SellerOrderLabel,
} from '../application/ports/order-labels';

const isSeller = (context: CallContext): boolean =>
  context.actor.kind === 'authenticated' && context.actor.population === 'seller';

/**
 * {@link OrderLabels} on ordering's order labels, under the reader's own context: an admin asks for
 * any order of the Market, a seller for its own parts only (ordering checks both again).
 */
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
        const part = sellerOrderIds.slice(at, at + MAX_ORDER_LABELS);
        const answer = isSeller(context)
          ? await this.ordering.ownOrderLabels(context, { sellerOrderIds: part })
          : await this.ordering.orderLabels(context, {
              orderIds: orderIds.slice(at, at + MAX_ORDER_LABELS),
              sellerOrderIds: part,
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
    const answer = isSeller(context)
      ? await this.ordering.ownOrderOfReference(context, { reference })
      : await this.ordering.orderOfReference(context, { reference });
    if (answer.ok) {
      const orderId: Id<'Order'> | null = answer.value;
      return orderId === null ? { kind: 'unknown' } : { kind: 'found', orderId };
    }
    const { code } = answer.error;
    if (code === 'access.denied') return { kind: 'not-allowed' };
    if (code === 'validation.failed') return { kind: 'not-reference' };
    // The check itself could not be made: a fault, not the typed text.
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
