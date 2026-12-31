import {
  subscription,
  type RegisteredSubscription,
} from '../../../../platform/events/event-subscriptions';
import { PayoutAccountChangeReportedEvent } from '../../../payments';
import type { PlacePayoutReportHold } from '../../application/use-cases/place-payout-report-hold.use-case';

/** The subscriber name: also the `handler` of `commission_payouts.inbox`. */
export const PLACE_PAYOUT_REPORT_HOLD_SUBSCRIBER = 'commission-payouts.place-payout-report-hold';

/**
 * Commission-payouts' subscription to `payments.payout-account-change-reported.v1` (condition HP-2): the
 * seller's payouts are held until an admin releases them. A refusal throws, so the delivery is retried
 * and, after its last attempt, dead-lettered with an alert; payments refuses transfers by itself.
 */
export const payoutReportSubscriptions = (
  place: PlacePayoutReportHold,
): RegisteredSubscription[] => [
  subscription({
    name: PLACE_PAYOUT_REPORT_HOLD_SUBSCRIBER,
    event: PayoutAccountChangeReportedEvent,
    async handle(event, delivery, context) {
      const { sellerId, reportId } = event.payload;
      const result = await place.execute(context, { delivery, sellerId, reportId });
      if (!result.ok) {
        throw new Error(`${PLACE_PAYOUT_REPORT_HOLD_SUBSCRIBER} refused: ${result.error.code}`);
      }
    },
  }),
];
