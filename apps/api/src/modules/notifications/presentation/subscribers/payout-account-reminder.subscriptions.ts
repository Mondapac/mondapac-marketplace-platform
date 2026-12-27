import {
  subscription,
  type RegisteredSubscription,
} from '../../../../platform/events/event-subscriptions';
import { PayoutAccountReminderRequestedEvent } from '../../../payments';
import type { SendPayoutAccountReminderMail } from '../../application/use-cases/send-payout-account-reminder-mail.use-case';

/** The subscriber name: also the `handler` of `notifications.inbox`. */
export const PAYOUT_ACCOUNT_REMINDER_MAIL_SUBSCRIBER = 'notifications.payout-account-reminder-mail';

/**
 * The reminder an admin asked for (accounting 2.2). A refusal throws, so the delivery is retried
 * and, after its last attempt, dead-lettered with an alert.
 */
export const payoutAccountReminderSubscriptions = (
  mail: SendPayoutAccountReminderMail,
): RegisteredSubscription[] => [
  subscription({
    name: PAYOUT_ACCOUNT_REMINDER_MAIL_SUBSCRIBER,
    event: PayoutAccountReminderRequestedEvent,
    handle: async (event, delivery, context) => {
      const result = await mail.execute(context, { delivery, sellerId: event.payload.sellerId });
      if (!result.ok) {
        throw new Error(`${PAYOUT_ACCOUNT_REMINDER_MAIL_SUBSCRIBER} refused: ${result.error.code}`);
      }
    },
  }),
];
