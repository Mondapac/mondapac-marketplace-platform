import {
  subscription,
  type RegisteredSubscription,
} from '../../../../platform/events/event-subscriptions';
import { OfferPublished } from '../../../catalog';
import { SellerAccessApproved } from '../../../identity';
import type { RecordApprovedSeller } from '../../application/use-cases/record-approved-seller.use-case';
import type { SendFirstProductLiveMail } from '../../application/use-cases/send-first-product-live-mail.use-case';

/** The subscriber names: also the `handler` of `notifications.inbox`. */
export const APPROVED_SELLER_SUBSCRIBER = 'notifications.record-approved-seller';
export const FIRST_PRODUCT_LIVE_MAIL_SUBSCRIBER = 'notifications.first-product-live-mail';

/**
 * Notifications' subscriptions for a seller's first days (seller sign-up PR 3.4): an approval is
 * recorded, and a published Offer may be the seller's first. A refusal throws, so the delivery is
 * retried and, after its last attempt, dead-lettered with an alert.
 */
export function sellerFirstDaysSubscriptions(
  record: RecordApprovedSeller,
  live: SendFirstProductLiveMail,
): RegisteredSubscription[] {
  return [
    subscription({
      name: APPROVED_SELLER_SUBSCRIBER,
      event: SellerAccessApproved,
      handle: async (event, delivery, context) => {
        const result = await record.execute(context, {
          delivery,
          sellerId: event.payload.sellerId,
          approvedAt: event.occurredAt,
        });
        if (!result.ok) {
          throw new Error(`${APPROVED_SELLER_SUBSCRIBER} refused: ${result.error.code}`);
        }
      },
    }),
    subscription({
      name: FIRST_PRODUCT_LIVE_MAIL_SUBSCRIBER,
      event: OfferPublished,
      handle: async (event, delivery, context) => {
        const result = await live.execute(context, {
          delivery,
          offerId: event.payload.offerId,
          sellerId: event.payload.sellerId,
        });
        if (!result.ok) {
          throw new Error(`${FIRST_PRODUCT_LIVE_MAIL_SUBSCRIBER} refused: ${result.error.code}`);
        }
      },
    }),
  ];
}
