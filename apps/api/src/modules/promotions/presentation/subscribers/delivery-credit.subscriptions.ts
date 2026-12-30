import {
  subscription,
  type RegisteredSubscription,
} from '../../../../platform/events/event-subscriptions';
import { RefundSucceeded, SellerOrderDelivered } from '../../../ordering';
import { CreditTakenBack } from '../../../wallet';
import type { CheckHeldReferral } from '../../application/use-cases/check-held-referral.use-case';
import type { ClawBackOnRefund } from '../../application/use-cases/claw-back-on-refund.use-case';
import type { CashbackOnDelivery } from '../../application/use-cases/cashback-on-delivery.use-case';
import type { RecordCreditTakeBack } from '../../application/use-cases/record-credit-take-back.use-case';
import type { QualifyReferralOnDelivery } from '../../application/use-cases/qualify-referral-on-delivery.use-case';
import { ReferralCheckRequested } from '../../domain/events';

/** The subscriber names: also the `handler` of `promotions.inbox`. */
export const CASHBACK_ON_DELIVERY_SUBSCRIBER = 'promotions.cashback-on-delivery';
export const QUALIFY_REFERRAL_ON_DELIVERY_SUBSCRIBER = 'promotions.qualify-referral-on-delivery';
export const CHECK_HELD_REFERRAL_SUBSCRIBER = 'promotions.check-held-referral';
export const CLAW_BACK_ON_REFUND_SUBSCRIBER = 'promotions.claw-back-on-refund';
export const RECORD_CREDIT_TAKE_BACK_SUBSCRIBER = 'promotions.record-credit-take-back';

/**
 * Promotions' subscriptions to `ordering.seller-order-delivered.v1` (phase 3): cashback and the
 * refer-a-friend reward. Entry adapters only: the decoded ids, the delivery and the Market's
 * system-actor context (the Market from the envelope) go unchanged to one `system` use case each.
 * A refusal throws, so the delivery is retried and, after its last attempt, dead-lettered with an
 * alert.
 */
export function deliveryCreditSubscriptions(
  cashback: CashbackOnDelivery,
  referral: QualifyReferralOnDelivery,
): RegisteredSubscription[] {
  return [
    subscription({
      name: CASHBACK_ON_DELIVERY_SUBSCRIBER,
      event: SellerOrderDelivered,
      handle: async (event, delivery, context) => {
        const result = await cashback.execute(context, {
          delivery,
          orderId: event.payload.orderId,
          sellerOrderId: event.payload.sellerOrderId,
        });
        if (!result.ok) {
          throw new Error(`${CASHBACK_ON_DELIVERY_SUBSCRIBER} refused: ${result.error.code}`);
        }
      },
    }),
    subscription({
      name: QUALIFY_REFERRAL_ON_DELIVERY_SUBSCRIBER,
      event: SellerOrderDelivered,
      handle: async (event, delivery, context) => {
        const result = await referral.execute(context, {
          delivery,
          orderId: event.payload.orderId,
          sellerOrderId: event.payload.sellerOrderId,
        });
        if (!result.ok) {
          throw new Error(
            `${QUALIFY_REFERRAL_ON_DELIVERY_SUBSCRIBER} refused: ${result.error.code}`,
          );
        }
      },
    }),
  ];
}

/**
 * Promotions' subscription to `ordering.refund-succeeded.v1` (customers phase 4c-2): a refund after
 * a cashback was credited takes back what the goods given back no longer earn. An entry adapter
 * like the ones above.
 */
export function refundClawbackSubscriptions(clawBack: ClawBackOnRefund): RegisteredSubscription[] {
  return [
    subscription({
      name: CLAW_BACK_ON_REFUND_SUBSCRIBER,
      event: RefundSucceeded,
      handle: async (event, delivery, context) => {
        const result = await clawBack.execute(context, {
          delivery,
          orderId: event.payload.orderId,
          sellerOrderId: event.payload.sellerOrderId,
          refundId: event.payload.refundId,
        });
        if (!result.ok) {
          throw new Error(`${CLAW_BACK_ON_REFUND_SUBSCRIBER} refused: ${result.error.code}`);
        }
      },
    }),
  ];
}

/**
 * Promotions' subscription to `wallet.credit-taken-back.v1`: an admin took back credit that a promotion
 * gave. An entry adapter like the ones above.
 */
export function creditTakeBackSubscriptions(
  record: RecordCreditTakeBack,
): RegisteredSubscription[] {
  return [
    subscription({
      name: RECORD_CREDIT_TAKE_BACK_SUBSCRIBER,
      event: CreditTakenBack,
      handle: async (event, delivery, context) => {
        const result = await record.execute(context, {
          delivery,
          takeBackId: event.payload.takeBackId,
        });
        if (!result.ok) {
          throw new Error(`${RECORD_CREDIT_TAKE_BACK_SUBSCRIBER} refused: ${result.error.code}`);
        }
      },
    }),
  ];
}

/**
 * Promotions' subscription to its own `promotions.referral-check-requested.v1` (marketing plan PR
 * 3.3): the worker answers an admin who released a held referral or wants it compared again. An
 * entry adapter like the ones above.
 */
export function referralCheckSubscriptions(check: CheckHeldReferral): RegisteredSubscription[] {
  return [
    subscription({
      name: CHECK_HELD_REFERRAL_SUBSCRIBER,
      event: ReferralCheckRequested,
      handle: async (event, delivery, context) => {
        const result = await check.execute(context, {
          delivery,
          referralId: event.payload.referralId,
        });
        if (!result.ok) {
          throw new Error(`${CHECK_HELD_REFERRAL_SUBSCRIBER} refused: ${result.error.code}`);
        }
      },
    }),
  ];
}
