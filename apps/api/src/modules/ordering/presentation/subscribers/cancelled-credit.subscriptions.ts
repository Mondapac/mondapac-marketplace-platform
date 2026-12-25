import type { Id } from '@mondapac/shared-kernel';
import {
  subscription,
  type RegisteredSubscription,
} from '../../../../platform/events/event-subscriptions';
import type { SettleCancelledCredit } from '../../application/use-cases/settle-cancelled-credit.use-case';
import { OrderCancelled } from '../../domain/events';

export const SETTLE_CANCELLED_CREDIT_SUBSCRIBER = 'ordering.settle-cancelled-credit';

/**
 * Ordering's subscription to its own `ordering.order-cancelled.v1` (marketing 3.1b): the store credit
 * of the order goes back. Every step has a key of the order, so a repeated delivery changes nothing
 * and no inbox row is kept (most cancelled orders hold no credit at all).
 * A refusal throws: the delivery is retried and, after its last attempt, dead-lettered with an
 * alert.
 */
export function cancelledCreditSubscriptions(
  settle: SettleCancelledCredit,
): RegisteredSubscription[] {
  return [
    subscription({
      name: SETTLE_CANCELLED_CREDIT_SUBSCRIBER,
      event: OrderCancelled,
      inbox: 'none',
      handle: async (event, _delivery, context) => {
        const result = await settle.execute(context, {
          orderId: event.payload.orderId as Id<'Order'>,
        });
        if (!result.ok) {
          throw new Error(`${SETTLE_CANCELLED_CREDIT_SUBSCRIBER} refused: ${result.error.code}`);
        }
      },
    }),
  ];
}
