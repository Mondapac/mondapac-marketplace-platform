import {
  subscription,
  type RegisteredSubscription,
} from '../../../../platform/events/event-subscriptions';
import type { SendApplicationReceiptMail } from '../../application/use-cases/send-application-receipt-mail.use-case';
import { BusinessFileSubmitted } from '../../domain/events';

/** The subscriber name: also the `handler` of `sellers.inbox`. */
export const APPLICATION_RECEIPT_MAIL_SUBSCRIBER = 'sellers.application-receipt-mail';

/**
 * Sellers' subscription to its own `sellers.business-file-submitted.v1` for the seller's receipt
 * (seller sign-up journey, PR 0.1): the ids, the delivery and the Market's system-actor context go
 * unchanged to the one `system` use case. A refusal throws, so the delivery is retried and, after
 * its last attempt, dead-lettered.
 */
export function applicationReceiptMailSubscriptions(
  mail: SendApplicationReceiptMail,
): RegisteredSubscription[] {
  return [
    subscription({
      name: APPLICATION_RECEIPT_MAIL_SUBSCRIBER,
      event: BusinessFileSubmitted,
      async handle(event, delivery, context) {
        const result = await mail.execute(context, {
          delivery,
          sellerId: event.payload.sellerId,
          revisionId: event.payload.revisionId,
          kind: event.payload.kind,
          authorKind: event.payload.authorKind,
          resubmission: event.payload.resubmission,
        });
        if (!result.ok) {
          throw new Error(`${APPLICATION_RECEIPT_MAIL_SUBSCRIBER} refused: ${result.error.code}`);
        }
      },
    }),
  ];
}
