import {
  subscription,
  type RegisteredSubscription,
} from '../../../../platform/events/event-subscriptions';
import type { SendTaxDifferenceMail } from '../../application/use-cases/send-tax-difference-mail.use-case';
import { TaxRegistrationDiffers } from '../../domain/events';

/** The subscriber name: also the `handler` of `sellers.inbox`. */
export const TAX_DIFFERENCE_MAIL_SUBSCRIBER = 'sellers.tax-difference-mail';

/**
 * Sellers' subscription to its own `sellers.tax-registration-differs.v1` for the seller's mail (tax
 * section PR 1.2): the seller id, the delivery and the Market's system-actor context go unchanged to the
 * one `system` use case. A refusal throws, so the delivery is retried and, after its last attempt,
 * dead-lettered.
 */
export function taxDifferenceMailSubscriptions(
  mail: SendTaxDifferenceMail,
): RegisteredSubscription[] {
  return [
    subscription({
      name: TAX_DIFFERENCE_MAIL_SUBSCRIBER,
      event: TaxRegistrationDiffers,
      async handle(event, delivery, context) {
        const result = await mail.execute(context, { delivery, sellerId: event.payload.sellerId });
        if (!result.ok) {
          throw new Error(`${TAX_DIFFERENCE_MAIL_SUBSCRIBER} refused: ${result.error.code}`);
        }
      },
    }),
  ];
}
