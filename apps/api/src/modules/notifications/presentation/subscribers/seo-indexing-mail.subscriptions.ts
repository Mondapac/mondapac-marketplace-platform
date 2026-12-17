import {
  subscription,
  type RegisteredSubscription,
  type SubscriberContext,
} from '../../../../platform/events/event-subscriptions';
import { StorefrontSeoIndexingChangedV2Event } from '../../../storefront';
import type { SendSeoIndexingChangedMail } from '../../application/use-cases/send-seo-indexing-changed-mail.use-case';

/** The subscriber name: also the `handler` of `notifications.inbox`. */
export const SEO_INDEXING_CHANGED_MAIL_SUBSCRIBER = 'notifications.seo-indexing-changed-mail';

/**
 * SEO settings phase 3: the senior admins' mail when the indexing switch changes. Passes the
 * decoded value and version, the delivery and the Market's system-actor context unchanged to one
 * `system` use case. A refusal throws, so the delivery is retried and, after its last attempt,
 * dead-lettered with an alert.
 */
export function seoIndexingMailSubscriptions(
  mail: SendSeoIndexingChangedMail,
): RegisteredSubscription[] {
  return [
    subscription({
      name: SEO_INDEXING_CHANGED_MAIL_SUBSCRIBER,
      event: StorefrontSeoIndexingChangedV2Event,
      handle: async (event, delivery, context: SubscriberContext): Promise<void> => {
        const result = await mail.execute(context, {
          delivery,
          indexing: event.payload.indexing,
          version: event.payload.version,
        });
        if (!result.ok) {
          throw new Error(`${SEO_INDEXING_CHANGED_MAIL_SUBSCRIBER} refused: ${result.error.code}`);
        }
      },
    }),
  ];
}
