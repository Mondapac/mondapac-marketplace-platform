import type { Id } from '@mondapac/shared-kernel';
import { SellerFilePurged } from '../../../sellers';
import {
  subscription,
  type RegisteredSubscription,
} from '../../../../platform/events/event-subscriptions';
import type { PurgeSellerCertificates } from '../../application/use-cases/purge-seller-certificates.use-case';

export const PURGE_SELLER_CERTIFICATES_SUBSCRIBER = 'certification.purge-seller-certificates';

/**
 * Certification's subscription to `sellers.seller-file-purged.v1` (seller sign-up; sellers design 8.4).
 * No inbox row: the use case is safe to repeat. A thrown error is tried again and, after the last
 * attempt, dead-lettered with an alert.
 */
export function sellerFilePurgedSubscriptions(
  purge: PurgeSellerCertificates,
): RegisteredSubscription[] {
  return [
    subscription({
      name: PURGE_SELLER_CERTIFICATES_SUBSCRIBER,
      event: SellerFilePurged,
      inbox: 'none',
      async handle(event, delivery, context) {
        const result = await purge.execute(context, {
          sellerId: event.payload.sellerId as Id<'Seller'>,
          causeEventId: delivery.eventId,
        });
        if (!result.ok) {
          throw new Error(`${PURGE_SELLER_CERTIFICATES_SUBSCRIBER} refused: ${result.error.code}`);
        }
      },
    }),
  ];
}
