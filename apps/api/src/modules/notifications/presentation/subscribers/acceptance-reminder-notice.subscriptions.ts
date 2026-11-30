import {
  subscription,
  type RegisteredSubscription,
} from '../../../../platform/events/event-subscriptions';
import { SellerOrderAcceptanceDueSoon } from '../../../ordering';
import type { RecordSellerNotice } from '../../application/use-cases/record-seller-notice.use-case';
import { SELLER_ORDER_ANSWER_SOON } from '../../domain/in-app-notice';

/** The subscriber name: also the `handler` of `notifications.inbox`. */
export const SELLER_ORDER_ANSWER_SOON_NOTICE_SUBSCRIBER =
  'notifications.seller-order-answer-soon-notice';

/**
 * Notifications' subscription to `ordering.seller-order-acceptance-due-soon.v1` (seller accept flow,
 * acceptance reminder): one "Answer soon" in-app notice for the seller, holding the seller order id
 * only. The event is written once per seller order, and the inbox keeps a repeated delivery from
 * adding a second notice. A refusal throws, so the delivery is retried and, after its last attempt,
 * dead-lettered with an alert.
 */
export function acceptanceReminderNoticeSubscriptions(
  notice: RecordSellerNotice,
): RegisteredSubscription[] {
  return [
    subscription({
      name: SELLER_ORDER_ANSWER_SOON_NOTICE_SUBSCRIBER,
      event: SellerOrderAcceptanceDueSoon,
      handle: async (event, delivery, context) => {
        const result = await notice.execute(context, {
          delivery,
          item: {
            kind: SELLER_ORDER_ANSWER_SOON,
            owner: { by: 'seller', sellerId: event.payload.sellerId },
            params: { sellerOrderId: event.payload.sellerOrderId },
          },
        });
        if (!result.ok) {
          throw new Error(
            `${SELLER_ORDER_ANSWER_SOON_NOTICE_SUBSCRIBER} refused: ${result.error.code}`,
          );
        }
      },
    }),
  ];
}
