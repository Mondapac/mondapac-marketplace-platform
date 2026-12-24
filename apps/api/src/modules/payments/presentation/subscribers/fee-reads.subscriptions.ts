import {
  subscription,
  type RegisteredSubscription,
} from '../../../../platform/events/event-subscriptions';
import { OrderPaid } from '../../../ordering';
import type { EnqueueFeeRead } from '../../application/use-cases/enqueue-fee-read.use-case';

export const ENQUEUE_FEE_READ_SUBSCRIBER = 'payments.enqueue-fee-read';

/**
 * Payments' subscription to `ordering.order-paid.v1` (net revenue PR 1.3): the money was captured,
 * so its processing fee can be read. The order id and the Market's system-actor context go to one
 * `system` use case, which queues the read once per order; so no inbox row is kept. A refusal
 * throws: the delivery is retried, and the daily pass is the net under it.
 */
export function feeReadSubscriptions(enqueue: EnqueueFeeRead): RegisteredSubscription[] {
  return [
    subscription({
      name: ENQUEUE_FEE_READ_SUBSCRIBER,
      event: OrderPaid,
      inbox: 'none',
      handle: async (event, _delivery, context) => {
        const result = await enqueue.execute(context, event.payload.orderId);
        if (!result.ok) {
          throw new Error(`${ENQUEUE_FEE_READ_SUBSCRIBER} refused: ${result.error.code}`);
        }
      },
    }),
  ];
}
