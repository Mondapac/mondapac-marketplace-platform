import {
  subscription,
  type RegisteredSubscription,
} from '../../../../platform/events/event-subscriptions';
import type { ConfirmCreditOrder } from '../../application/use-cases/confirm-credit-order.use-case';
import { OrderCoveredByCredit } from '../../domain/events';

export const CONFIRM_CREDIT_ORDER_SUBSCRIBER = 'ordering.confirm-credit-order';

/**
 * Ordering's subscription to its own `ordering.order-covered-by-credit.v1` (marketing 3.1c): the order
 * runs the steps a card payment runs on Stripe's event. Every step has a key of the order, so a
 * repeated delivery changes nothing and no inbox row is kept. A refusal throws and the delivery is retried; after its last
 * attempt the job `ordering.finish-credit-orders` goes on alone.
 */
export function creditOrderSubscriptions(confirm: ConfirmCreditOrder): RegisteredSubscription[] {
  return [
    subscription({
      name: CONFIRM_CREDIT_ORDER_SUBSCRIBER,
      event: OrderCoveredByCredit,
      inbox: 'none',
      handle: async (event, delivery, context) => {
        const result = await confirm.execute(context, {
          orderId: event.payload.orderId,
          attempt: delivery.attempt,
        });
        if (!result.ok) {
          throw new Error(`${CONFIRM_CREDIT_ORDER_SUBSCRIBER} refused: ${result.error.code}`);
        }
      },
    }),
  ];
}
