import type { Id } from '@mondapac/shared-kernel';
import {
  deliveredWithoutInbox,
  type EventDelivery,
} from '../../../../platform/events/event-delivery';
import {
  subscription,
  type RegisteredSubscription,
  type SubscriberContext,
} from '../../../../platform/events/event-subscriptions';
import type {
  RecordAdminReviewNotice,
  RecordAdminReviewNoticeInput,
} from '../../application/use-cases/record-admin-review-notice.use-case';
import type {
  MailTextNoticeInput,
  SendMailTextNotice,
} from '../../application/use-cases/send-mail-text-notice.use-case';
import { MailTextChangedEvent, MailTextsReturnedEvent } from '../../domain/events';
import { ADMIN_MAIL_TEXT_CHANGED } from '../../domain/in-app-notice';

/** The subscriber names: also the `handler` of `notifications.inbox`. */
export const MAIL_TEXT_SUBSCRIBERS = {
  changedMail: 'notifications.mail-text-changed-mail',
  changedNotice: 'notifications.admin-mail-text-changed-notice',
  returnedMail: 'notifications.mail-texts-returned-mail',
  returnedNotice: 'notifications.admin-mail-texts-returned-notice',
} as const;

/**
 * A text in force changed: a mail and a panel notice to the admins who may publish texts. The return of
 * every email at once is told once, not once per email. A refusal throws, so the delivery is retried and
 * then dead-lettered with an alert.
 */
export function mailTextSubscriptions(
  mail: SendMailTextNotice,
  notice: RecordAdminReviewNotice,
): RegisteredSubscription[] {
  const send = async (name: string, context: SubscriberContext, input: MailTextNoticeInput) => {
    const result = await mail.execute(context, input);
    if (!result.ok) throw new Error(`${name} refused: ${result.error.code}`);
  };
  const record = async (
    name: string,
    context: SubscriberContext,
    delivery: EventDelivery,
    action: Extract<
      RecordAdminReviewNoticeInput['item'],
      { kind: typeof ADMIN_MAIL_TEXT_CHANGED }
    >['action'],
    textId: Id<'MailText'>,
  ) => {
    const item = { kind: ADMIN_MAIL_TEXT_CHANGED, action, textId } as const;
    const result = await notice.execute(context, { delivery, item });
    if (!result.ok) throw new Error(`${name} refused: ${result.error.code}`);
  };
  const { changedMail, changedNotice, returnedMail, returnedNotice } = MAIL_TEXT_SUBSCRIBERS;
  return [
    subscription({
      name: changedMail,
      event: MailTextChangedEvent,
      handle: async (event, delivery, context) => {
        const { action, revision } = event.payload;
        if (action === 'all-reset') return deliveredWithoutInbox(delivery);
        const textId = event.aggregateId as Id<'MailText'>;
        await send(changedMail, context, { delivery, textId, revision, returned: null });
      },
    }),
    subscription({
      name: changedNotice,
      event: MailTextChangedEvent,
      handle: async (event, delivery, context) => {
        const { action } = event.payload;
        if (action === 'all-reset') return deliveredWithoutInbox(delivery);
        await record(changedNotice, context, delivery, action, event.aggregateId as Id<'MailText'>);
      },
    }),
    subscription({
      name: returnedMail,
      event: MailTextsReturnedEvent,
      handle: (event, delivery, context) =>
        send(returnedMail, context, {
          delivery,
          textId: event.payload.text as Id<'MailText'>,
          revision: event.payload.revision,
          returned: event.payload.mails,
        }),
    }),
    subscription({
      name: returnedNotice,
      event: MailTextsReturnedEvent,
      handle: (event, delivery, context) =>
        record(
          returnedNotice,
          context,
          delivery,
          'all-reset',
          event.payload.text as Id<'MailText'>,
        ),
    }),
  ];
}
