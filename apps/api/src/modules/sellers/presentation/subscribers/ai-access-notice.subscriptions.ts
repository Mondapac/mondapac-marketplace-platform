import {
  subscription,
  type RegisteredSubscription,
} from '../../../../platform/events/event-subscriptions';
import type { SendAiAccessNotice } from '../../application/use-cases/send-ai-access-notice.use-case';
import { SellerAiAccessEnabled } from '../../domain/events';

/** The subscriber name: also the `handler` of `sellers.inbox`. */
export const AI_ACCESS_NOTICE_SUBSCRIBER = 'sellers.ai-access-notice';

/**
 * Sellers' subscription to its own `sellers.ai-access-enabled.v1` (Hassan L4): the seller id, the
 * delivery and the Market's system-actor context go unchanged to the one `system` use case. A
 * refusal throws, so the delivery is retried and, after its last attempt, dead-lettered.
 */
export function aiAccessNoticeSubscriptions(notice: SendAiAccessNotice): RegisteredSubscription[] {
  return [
    subscription({
      name: AI_ACCESS_NOTICE_SUBSCRIBER,
      event: SellerAiAccessEnabled,
      async handle(event, delivery, context) {
        const result = await notice.execute(context, {
          delivery,
          sellerId: event.payload.sellerId,
        });
        if (!result.ok) {
          throw new Error(`${AI_ACCESS_NOTICE_SUBSCRIBER} refused: ${result.error.code}`);
        }
      },
    }),
  ];
}
