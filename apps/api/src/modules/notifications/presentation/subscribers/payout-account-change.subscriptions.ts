import type { CallContext } from '@mondapac/shared-kernel';
import type { EventDelivery } from '../../../../platform/events/event-delivery';
import {
  subscription,
  type RegisteredSubscription,
} from '../../../../platform/events/event-subscriptions';
import {
  PayoutAccountChangedEvent,
  PayoutAccountChangeReportedEvent,
  PayoutAccountReportNotedEvent,
} from '../../../payments';
import type { RecordAdminReviewNotice } from '../../application/use-cases/record-admin-review-notice.use-case';
import type { SendPayoutAccountChangedMail } from '../../application/use-cases/send-payout-account-changed-mail.use-case';
import {
  ADMIN_PAYOUT_ACCOUNT_REPORTED,
  type PAYOUT_ACCOUNT_REPORT_NEWS_CODES,
} from '../../domain/in-app-notice';

/** The subscriber names: also the `handler` of `notifications.inbox`. */
export const PAYOUT_ACCOUNT_CHANGED_MAIL_SUBSCRIBER = 'notifications.payout-account-changed-mail';
export const ADMIN_PAYOUT_ACCOUNT_REPORTED_NOTICE_SUBSCRIBER =
  'notifications.admin-payout-account-reported-notice';
export const ADMIN_PAYOUT_ACCOUNT_REPORT_NOTED_NOTICE_SUBSCRIBER =
  'notifications.admin-payout-account-report-noted-notice';

/**
 * Condition HP-2 for a seller's payout account: the Owner's mail about every change, which no preference
 * switches off, and the admins' notice when somebody says "this wasn't me", takes it back, or when
 * Stripe's payouts go on with the report still open. A refusal throws, so the delivery is retried and,
 * after its last attempt, dead-lettered with an alert.
 */
export function payoutAccountChangeSubscriptions(
  mail: SendPayoutAccountChangedMail,
  adminNotice: RecordAdminReviewNotice,
): RegisteredSubscription[] {
  const tellAdmins = async (
    name: string,
    context: CallContext,
    delivery: EventDelivery,
    sellerId: string,
    news: (typeof PAYOUT_ACCOUNT_REPORT_NEWS_CODES)[number],
  ): Promise<void> => {
    const result = await adminNotice.execute(context, {
      delivery,
      item: { kind: ADMIN_PAYOUT_ACCOUNT_REPORTED, sellerId, news },
    });
    if (!result.ok) throw new Error(`${name} refused: ${result.error.code}`);
  };
  return [
    subscription({
      name: PAYOUT_ACCOUNT_CHANGED_MAIL_SUBSCRIBER,
      event: PayoutAccountChangedEvent,
      handle: async (event, delivery, context) => {
        const result = await mail.execute(context, { delivery, sellerId: event.payload.sellerId });
        if (!result.ok) {
          throw new Error(
            `${PAYOUT_ACCOUNT_CHANGED_MAIL_SUBSCRIBER} refused: ${result.error.code}`,
          );
        }
      },
    }),
    subscription({
      name: ADMIN_PAYOUT_ACCOUNT_REPORTED_NOTICE_SUBSCRIBER,
      event: PayoutAccountChangeReportedEvent,
      handle: (event, delivery, context) =>
        tellAdmins(
          ADMIN_PAYOUT_ACCOUNT_REPORTED_NOTICE_SUBSCRIBER,
          context,
          delivery,
          event.payload.sellerId,
          'reported',
        ),
    }),
    subscription({
      name: ADMIN_PAYOUT_ACCOUNT_REPORT_NOTED_NOTICE_SUBSCRIBER,
      event: PayoutAccountReportNotedEvent,
      handle: (event, delivery, context) =>
        tellAdmins(
          ADMIN_PAYOUT_ACCOUNT_REPORT_NOTED_NOTICE_SUBSCRIBER,
          context,
          delivery,
          event.payload.sellerId,
          event.payload.news,
        ),
    }),
  ];
}
