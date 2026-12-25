import {
  subscription,
  type RegisteredSubscription,
} from '../../../../platform/events/event-subscriptions';
import { OrderCancelled } from '../../../ordering';
import type { ReleaseCancelledRewards } from '../../application/use-cases/release-cancelled-rewards.use-case';

/** The subscriber name: also the `handler` of `commission_payouts.inbox`. */
export const RELEASE_CANCELLED_REWARDS_SUBSCRIBER = 'commission-payouts.release-cancelled-rewards';

/**
 * Commission-payouts' subscription to `ordering.order-cancelled.v1` (marketing plan PR 3.6): the order
 * id, the delivery and the Market's system-actor context go unchanged to one `system` use case. A
 * refusal throws, so the delivery is retried and, after its last attempt, dead-lettered with an alert.
 */
export function rewardSubscriptions(release: ReleaseCancelledRewards): RegisteredSubscription[] {
  return [
    subscription({
      name: RELEASE_CANCELLED_REWARDS_SUBSCRIBER,
      event: OrderCancelled,
      handle: async (event, delivery, context) => {
        const result = await release.execute(context, { delivery, orderId: event.payload.orderId });
        if (!result.ok) {
          throw new Error(`${RELEASE_CANCELLED_REWARDS_SUBSCRIBER} refused: ${result.error.code}`);
        }
      },
    }),
  ];
}
