import {
  subscription,
  type RegisteredSubscription,
} from '../../../../platform/events/event-subscriptions';
import type { SendPayoutAccountMail } from '../../application/use-cases/send-payout-account-mail.use-case';
import { SellerPayoutAccountNoticeDue } from '../../domain/events';

/** The subscriber name: also the `handler` of `sellers.inbox`. */
export const PAYOUT_ACCOUNT_MAIL_SUBSCRIBER = 'sellers.payout-account-mail';

/**
 * Sellers' subscription to its own `sellers.payout-account-notice-due.v1` for the owner's mail (lawyer's
 * answer 8). A refusal throws, so the delivery is retried and, after its last attempt, dead-lettered.
 */
export function payoutAccountMailSubscriptions(
  mail: SendPayoutAccountMail,
): RegisteredSubscription[] {
  return [
    subscription({
      name: PAYOUT_ACCOUNT_MAIL_SUBSCRIBER,
      event: SellerPayoutAccountNoticeDue,
      async handle(event, delivery, context) {
        const result = await mail.execute(context, { delivery, ...event.payload });
        if (!result.ok)
          throw new Error(`${PAYOUT_ACCOUNT_MAIL_SUBSCRIBER} refused: ${result.error.code}`);
      },
    }),
  ];
}
