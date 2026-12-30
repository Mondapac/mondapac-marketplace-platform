import {
  subscription,
  type RegisteredSubscription,
} from '../../../../platform/events/event-subscriptions';
import type { SendApplicationReminderMail } from '../../application/use-cases/send-application-reminder-mail.use-case';
import { ApplicationReminderDue } from '../../domain/events';

/** The subscriber name: also the `handler` of `sellers.inbox`. */
export const APPLICATION_REMINDER_MAIL_SUBSCRIBER = 'sellers.application-reminder-mail';

/** The mail of a counted reminder (seller sign-up journey PR 4.1). A refusal throws: tried again. */
export function applicationReminderMailSubscriptions(
  mail: SendApplicationReminderMail,
): RegisteredSubscription[] {
  return [
    subscription({
      name: APPLICATION_REMINDER_MAIL_SUBSCRIBER,
      event: ApplicationReminderDue,
      async handle(event, delivery, context) {
        const result = await mail.execute(context, { delivery, sellerId: event.payload.sellerId });
        if (!result.ok) {
          throw new Error(`${APPLICATION_REMINDER_MAIL_SUBSCRIBER} refused: ${result.error.code}`);
        }
      },
    }),
  ];
}
