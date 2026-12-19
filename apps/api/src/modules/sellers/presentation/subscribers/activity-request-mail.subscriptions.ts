import {
  subscription,
  type RegisteredSubscription,
} from '../../../../platform/events/event-subscriptions';
import type { SendActivityRequestResultMail } from '../../application/use-cases/send-activity-request-result-mail.use-case';
import { SellerActivityChangeRequestDecided } from '../../domain/events';

/** The subscriber name: also the `handler` of `sellers.inbox`. */
export const ACTIVITY_REQUEST_MAIL_SUBSCRIBER = 'sellers.activity-request-result-mail';

/**
 * Sellers' subscription to its own `sellers.activity-change-request-decided.v1` (business
 * activities v2 phase 3): the ids, the delivery and the Market's system-actor context go unchanged
 * to the one `system` use case. A refusal throws, so the delivery is retried and, after its last
 * attempt, dead-lettered.
 */
export function activityRequestMailSubscriptions(
  mail: SendActivityRequestResultMail,
): RegisteredSubscription[] {
  return [
    subscription({
      name: ACTIVITY_REQUEST_MAIL_SUBSCRIBER,
      event: SellerActivityChangeRequestDecided,
      async handle(event, delivery, context) {
        const result = await mail.execute(context, {
          delivery,
          requestId: event.payload.requestId,
          sellerId: event.payload.sellerId,
        });
        if (!result.ok) {
          throw new Error(`${ACTIVITY_REQUEST_MAIL_SUBSCRIBER} refused: ${result.error.code}`);
        }
      },
    }),
  ];
}
