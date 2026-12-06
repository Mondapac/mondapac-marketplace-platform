import {
  subscription,
  type RegisteredSubscription,
} from '../../../../platform/events/event-subscriptions';
import { ReviewUpdateForAuthor } from '../../../reviews';
import type { RecordCustomerNotice } from '../../application/use-cases/record-customer-notice.use-case';

/** The subscriber name: also the `handler` of `notifications.inbox`. */
export const CUSTOMER_REVIEW_NOTICE_SUBSCRIBER = 'notifications.customer-review-notice';

/**
 * Notifications' subscription for the buyer's own reviews (reviews v2 phase 5): what happened to a
 * review becomes one notice in the author's account. Ids and codes only. A refusal throws, so the
 * delivery is retried and, after its last attempt, dead-lettered with an alert.
 */
export function customerReviewNoticeSubscriptions(
  notice: RecordCustomerNotice,
): RegisteredSubscription[] {
  return [
    subscription({
      name: CUSTOMER_REVIEW_NOTICE_SUBSCRIBER,
      event: ReviewUpdateForAuthor,
      handle: async (event, delivery, context) => {
        const result = await notice.execute(context, {
          delivery,
          item: {
            accountId: event.payload.accountId,
            reviewId: event.payload.reviewId,
            productId: event.payload.productId,
            update: event.payload.update,
            reason: event.payload.reason,
          },
        });
        if (!result.ok) {
          throw new Error(`${CUSTOMER_REVIEW_NOTICE_SUBSCRIBER} refused: ${result.error.code}`);
        }
      },
    }),
  ];
}
