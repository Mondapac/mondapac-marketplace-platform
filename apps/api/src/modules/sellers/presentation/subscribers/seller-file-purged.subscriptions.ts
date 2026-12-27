import type { Id } from '@mondapac/shared-kernel';
import {
  subscription,
  type RegisteredSubscription,
} from '../../../../platform/events/event-subscriptions';
import type { ErasePurgedSellerAcceptances } from '../../application/use-cases/erase-purged-seller-acceptances.use-case';
import type { ErasePurgedSellerAccess } from '../../application/use-cases/erase-purged-seller-access.use-case';
import { SellerFilePurged } from '../../domain/events';

/** The subscriber names of the two handlers that finish a purge in `identity` and `legal`. */
export const ERASE_PURGED_ACCESS_SUBSCRIBER = 'sellers.erase-purged-access';
export const ERASE_PURGED_ACCEPTANCES_SUBSCRIBER = 'sellers.erase-purged-acceptances';

/**
 * Sellers' own subscriptions to `sellers.seller-file-purged.v1` (sellers design 8.4, Q-M6). Neither
 * needs an inbox row: both use cases are safe to repeat. A thrown error is tried again and, after the
 * last attempt, dead-lettered with an alert (P 6.4).
 */
export function sellerFilePurgedSubscriptions(
  access: ErasePurgedSellerAccess,
  acceptances: ErasePurgedSellerAcceptances,
): RegisteredSubscription[] {
  const handlers = [
    [ERASE_PURGED_ACCESS_SUBSCRIBER, access],
    [ERASE_PURGED_ACCEPTANCES_SUBSCRIBER, acceptances],
  ] as const;
  return handlers.map(([name, useCase]) =>
    subscription({
      name,
      event: SellerFilePurged,
      inbox: 'none',
      async handle(event, _delivery, context) {
        const sellerId = event.payload.sellerId as Id<'Seller'>;
        const result = await useCase.execute(context, { sellerId });
        if (!result.ok) throw new Error(`${name} refused`);
      },
    }),
  );
}
