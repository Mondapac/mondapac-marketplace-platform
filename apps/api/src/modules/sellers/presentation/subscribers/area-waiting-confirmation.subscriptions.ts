import {
  subscription,
  type RegisteredSubscription,
} from '../../../../platform/events/event-subscriptions';
import type { SendAreaWaitingConfirmation } from '../../application/use-cases/send-area-waiting-confirmation.use-case';
import { AreaWaitingRequested } from '../../domain/events';

/** The subscriber name: also the `handler` of `sellers.inbox`. */
export const AREA_WAITING_CONFIRMATION_SUBSCRIBER = 'sellers.area-waiting-confirmation';

/**
 * Sellers' subscription to its own `sellers.area-waiting-requested.v1`: the mail that confirms the
 * address. A refusal throws, so the delivery is retried and, after its last attempt, dead-lettered.
 */
export const areaWaitingConfirmationSubscriptions = (
  mail: SendAreaWaitingConfirmation,
): RegisteredSubscription[] => [
  subscription({
    name: AREA_WAITING_CONFIRMATION_SUBSCRIBER,
    event: AreaWaitingRequested,
    async handle(event, delivery, context) {
      const result = await mail.execute(context, { delivery, entryId: event.payload.entryId });
      if (!result.ok) {
        throw new Error(`${AREA_WAITING_CONFIRMATION_SUBSCRIBER} refused: ${result.error.code}`);
      }
    },
  }),
];
