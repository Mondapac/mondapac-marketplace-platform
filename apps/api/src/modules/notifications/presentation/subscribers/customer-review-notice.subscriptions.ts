import {
  subscription,
  type RegisteredSubscription,
} from '../../../../platform/events/event-subscriptions';
import { ReviewDisputedForAuthor, ReviewUpdateForAuthor } from '../../../reviews';
import type { RecordCustomerNotice } from '../../application/use-cases/record-customer-notice.use-case';

/** The subscriber name: also the `handler` of `notifications.inbox`. */
export const CUSTOMER_REVIEW_NOTICE_SUBSCRIBER = 'notifications.customer-review-notice';
/** The same for a review that the shop's dispute hides until it is checked. */
export const CUSTOMER_REVIEW_DISPUTED_NOTICE_SUBSCRIBER =
  'notifications.customer-review-disputed-notice';

/**
 * Notifications' subscription for the buyer's own reviews (reviews v2 phase 5): what happened to a
 * review becomes one notice in the author's account. Ids and codes only. A refusal throws, so the
 * delivery is retried and, after its last attempt, dead-lettered with an alert.
 */
export function customerReviewNoticeSubscriptions(
  notice: RecordCustomerNotice,
): RegisteredSubscription[] {
  const record = async (
    context: Parameters<RecordCustomerNotice['execute']>[0],
    input: Parameters<RecordCustomerNotice['execute']>[1],
  ) => {
    const result = await notice.execute(context, input);
    if (!result.ok) {
      throw new Error(`${input.delivery.subscriber} refused: ${result.error.code}`);
    }
  };
  return [
    subscription({
      name: CUSTOMER_REVIEW_NOTICE_SUBSCRIBER,
      event: ReviewUpdateForAuthor,
      handle: (event, delivery, context) =>
        record(context, {
          delivery,
          item: {
            accountId: event.payload.accountId,
            reviewId: event.payload.reviewId,
            productId: event.payload.productId,
            update: event.payload.update,
            reason: event.payload.reason,
          },
        }),
    }),
    subscription({
      name: CUSTOMER_REVIEW_DISPUTED_NOTICE_SUBSCRIBER,
      event: ReviewDisputedForAuthor,
      handle: (event, delivery, context) =>
        record(context, {
          delivery,
          item: { ...event.payload, update: 'held-disputed', reason: 'none' },
        }),
    }),
  ];
}
