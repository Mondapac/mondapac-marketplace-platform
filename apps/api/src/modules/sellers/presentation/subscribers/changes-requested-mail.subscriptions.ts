import {
  subscription,
  type RegisteredSubscription,
} from '../../../../platform/events/event-subscriptions';
import type { SendChangesRequestedMail } from '../../application/use-cases/send-changes-requested-mail.use-case';
import { BusinessFileChangesRequested } from '../../domain/events';

/** The subscriber name: also the `handler` of `sellers.inbox`. */
export const CHANGES_REQUESTED_MAIL_SUBSCRIBER = 'sellers.changes-requested-mail';

/**
 * Sellers' subscription to its own `sellers.business-file-changes-requested.v1` for the seller's
 * mail (ADR-0071 decision 1.7): the ids, the delivery and the Market's system-actor context go
 * unchanged to the one `system` use case. A refusal throws, so the delivery is retried and, after
 * its last attempt, dead-lettered.
 */
export function changesRequestedMailSubscriptions(
  mail: SendChangesRequestedMail,
): RegisteredSubscription[] {
  return [
    subscription({
      name: CHANGES_REQUESTED_MAIL_SUBSCRIBER,
      event: BusinessFileChangesRequested,
      async handle(event, delivery, context) {
        const result = await mail.execute(context, {
          delivery,
          sellerId: event.payload.sellerId,
          revisionId: event.payload.revisionId,
        });
        if (!result.ok) {
          throw new Error(`${CHANGES_REQUESTED_MAIL_SUBSCRIBER} refused: ${result.error.code}`);
        }
      },
    }),
  ];
}
