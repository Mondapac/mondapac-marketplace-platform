import {
  subscription,
  type RegisteredSubscription,
} from '../../../../platform/events/event-subscriptions';
import type { SendTermsMail } from '../../application/use-cases/send-terms-mail.use-case';
import { SellerTermsNoticeDue } from '../../domain/events';

/** The subscriber name: also the `handler` of `sellers.inbox`. */
export const TERMS_MAIL_SUBSCRIBER = 'sellers.terms-mail';

/**
 * Sellers' subscription to its own `sellers.terms-notice-due.v1` for the owner's mail (lawyer's answer
 * 10). A refusal throws, so the delivery is retried and, after its last attempt, dead-lettered.
 */
export function termsMailSubscriptions(mail: SendTermsMail): RegisteredSubscription[] {
  return [
    subscription({
      name: TERMS_MAIL_SUBSCRIBER,
      event: SellerTermsNoticeDue,
      async handle(event, delivery, context) {
        const result = await mail.execute(context, { delivery, ...event.payload });
        if (!result.ok) throw new Error(`${TERMS_MAIL_SUBSCRIBER} refused: ${result.error.code}`);
      },
    }),
  ];
}
