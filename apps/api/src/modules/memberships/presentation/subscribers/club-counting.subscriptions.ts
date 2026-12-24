import {
  subscription,
  type RegisteredSubscription,
  type SubscriberContext,
} from '../../../../platform/events/event-subscriptions';
import { RefundSucceeded, SellerOrderDelivered } from '../../../ordering';
import type { CountClubOrder } from '../../application/use-cases/count-club-order.use-case';

export const COUNT_ON_DELIVERY_SUBSCRIBER = 'memberships.count-order-on-delivery';
export const COUNT_ON_REFUND_SUBSCRIBER = 'memberships.count-order-on-refund';

/**
 * The buyer club's order counting (membership plan PR 1.1). Both events only say "read this seller
 * order again": the use case writes the row from the orders as they are now, so a repeated event or
 * a refund that arrives before its delivery is harmless and no inbox row is kept. A refusal throws:
 * the delivery is retried and, after its last attempt, dead-lettered; the daily compare also
 * catches it. Imported only by `MembershipsOrderEventsModule`.
 */
export function clubCountingSubscriptions(count: CountClubOrder): RegisteredSubscription[] {
  const run = async (
    name: string,
    context: SubscriberContext,
    payload: { readonly orderId: string; readonly sellerOrderId: string },
  ): Promise<void> => {
    const result = await count.execute(context, {
      orderId: payload.orderId,
      sellerOrderId: payload.sellerOrderId,
    });
    if (!result.ok) throw new Error(`${name} refused: ${result.error.code}`);
  };
  return [
    subscription({
      name: COUNT_ON_DELIVERY_SUBSCRIBER,
      event: SellerOrderDelivered,
      inbox: 'none',
      handle: (event, _delivery, context) =>
        run(COUNT_ON_DELIVERY_SUBSCRIBER, context, event.payload),
    }),
    subscription({
      name: COUNT_ON_REFUND_SUBSCRIBER,
      event: RefundSucceeded,
      inbox: 'none',
      handle: (event, _delivery, context) =>
        run(COUNT_ON_REFUND_SUBSCRIBER, context, event.payload),
    }),
  ];
}
