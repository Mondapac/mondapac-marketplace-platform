import {
  subscription,
  type RegisteredSubscription,
} from '../../../../platform/events/event-subscriptions';
import { SellerOrderDelivered } from '../../../ordering';
import type { RecordReviewRequest } from '../../application/use-cases/record-review-request.use-case';

/** The subscriber name: also the `handler` of `notifications.inbox`. */
export const REVIEW_REQUEST_SUBSCRIBER = 'notifications.review-request';

/**
 * Notifications' subscription to `ordering.seller-order-delivered.v1` (reviews v2 phase 5): keeps
 * the delivered seller order for the "How was your order?" mail. Recording is idempotent, so a
 * repeated delivery changes nothing. A refusal throws, so the delivery is retried and, after its
 * last attempt, dead-lettered with an alert.
 */
export function reviewRequestSubscriptions(record: RecordReviewRequest): RegisteredSubscription[] {
  return [
    subscription({
      name: REVIEW_REQUEST_SUBSCRIBER,
      event: SellerOrderDelivered,
      inbox: 'none',
      handle: async (event, _delivery, context) => {
        const result = await record.execute(context, {
          orderId: event.payload.orderId,
          sellerOrderId: event.payload.sellerOrderId,
        });
        if (!result.ok) {
          throw new Error(`${REVIEW_REQUEST_SUBSCRIBER} refused: ${result.error.code}`);
        }
      },
    }),
  ];
}
