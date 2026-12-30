import {
  subscription,
  type RegisteredSubscription,
} from '../../../../platform/events/event-subscriptions';
import { SellerPayoutAccountNoticeDue } from '../../../sellers';
import type { PlacePayoutReviewHold } from '../../application/use-cases/place-payout-review-hold.use-case';

/** The subscriber name: also the `handler` of `commission_payouts.inbox`. */
export const PLACE_PAYOUT_REVIEW_HOLD_SUBSCRIBER = 'commission-payouts.place-payout-review-hold';

/**
 * Commission-payouts' subscription to `sellers.payout-account-notice-due.v1` (lawyer's answer 8): the
 * notice `review` holds the seller's payouts until a person has looked at the case; every other notice
 * is the seller's mail only. A refusal throws, so the delivery is retried and, after its last attempt,
 * dead-lettered with an alert.
 */
export function payoutReviewSubscriptions(place: PlacePayoutReviewHold): RegisteredSubscription[] {
  return [
    subscription({
      name: PLACE_PAYOUT_REVIEW_HOLD_SUBSCRIBER,
      event: SellerPayoutAccountNoticeDue,
      async handle(event, delivery, context) {
        const { notice, sellerId, caseId } = event.payload;
        if (notice !== 'review') return;
        const result = await place.execute(context, { delivery, sellerId, caseId });
        if (!result.ok) {
          throw new Error(`${PLACE_PAYOUT_REVIEW_HOLD_SUBSCRIBER} refused: ${result.error.code}`);
        }
      },
    }),
  ];
}
