import { parseId } from '@mondapac/shared-kernel';
import {
  subscription,
  type RegisteredSubscription,
} from '../../../../platform/events/event-subscriptions';
import { CreditSettled, CreditTakenBack } from '../../../wallet';
import type { SendCreditSettledMail } from '../../application/use-cases/send-credit-settled-mail.use-case';
import type { SendCreditTakenBackMail } from '../../application/use-cases/send-credit-taken-back-mail.use-case';

/** The subscriber names: also the `handler` of `notifications.inbox`. */
export const CREDIT_SETTLED_MAIL_SUBSCRIBER = 'notifications.credit-settled-mail';
export const CREDIT_TAKEN_BACK_MAIL_SUBSCRIBER = 'notifications.credit-taken-back-mail';

/**
 * Notifications' subscription to `wallet.credit-settled.v1`: tells the customer what became of their
 * store credit. A refusal throws, so the delivery is retried and, after its last attempt,
 * dead-lettered with an alert.
 */
export function creditSettledMailSubscriptions(
  mail: SendCreditSettledMail,
): RegisteredSubscription[] {
  return [
    subscription({
      name: CREDIT_SETTLED_MAIL_SUBSCRIBER,
      event: CreditSettled,
      handle: async (event, delivery, context) => {
        const id = parseId<'WalletCreditSettlement'>(event.payload.settlementId);
        if (!id.ok) throw new Error(`${CREDIT_SETTLED_MAIL_SUBSCRIBER}: a malformed id`);
        const result = await mail.execute(context, { delivery, settlementId: id.value });
        if (!result.ok) {
          throw new Error(`${CREDIT_SETTLED_MAIL_SUBSCRIBER} refused: ${result.error.code}`);
        }
      },
    }),
  ];
}

/** The same for `wallet.credit-taken-back.v1`: an admin took store credit back. */
export function creditTakenBackMailSubscriptions(
  mail: SendCreditTakenBackMail,
): RegisteredSubscription[] {
  return [
    subscription({
      name: CREDIT_TAKEN_BACK_MAIL_SUBSCRIBER,
      event: CreditTakenBack,
      handle: async (event, delivery, context) => {
        const id = parseId<'WalletCreditSettlement'>(event.payload.takeBackId);
        if (!id.ok) throw new Error(`${CREDIT_TAKEN_BACK_MAIL_SUBSCRIBER}: a malformed id`);
        const result = await mail.execute(context, { delivery, takeBackId: id.value });
        if (!result.ok) {
          throw new Error(`${CREDIT_TAKEN_BACK_MAIL_SUBSCRIBER} refused: ${result.error.code}`);
        }
      },
    }),
  ];
}
