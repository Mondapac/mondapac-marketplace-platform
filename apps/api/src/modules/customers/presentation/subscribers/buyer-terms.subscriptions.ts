import {
  subscription,
  type RegisteredSubscription,
  type SubscriberContext,
} from '../../../../platform/events/event-subscriptions';
import { CustomerAccountRegistered, SignUpRepeated } from '../../../identity';
import { OrderPaid } from '../../../ordering';
import type {
  RecordBuyerTermsInput,
  RecordCustomerBuyerTerms,
} from '../../application/use-cases/record-buyer-terms.use-case';

export const BUYER_TERMS_SUBSCRIBERS = {
  registered: 'customers.buyer-terms-registered',
  signedUpAgain: 'customers.buyer-terms-signed-up-again',
  orderPaid: 'customers.buyer-terms-order-paid',
} as const;

/**
 * Has the accepted version of the Terms of use recorded, from the events that follow a "you agree
 * to the Terms of use". No inbox: legal keeps one record per customer and version, so a second
 * delivery changes nothing. A refusal throws, so the delivery is retried.
 */
export function buyerTermsSubscriptions(
  record: RecordCustomerBuyerTerms,
): RegisteredSubscription[] {
  const run = async (name: string, context: SubscriberContext, input: RecordBuyerTermsInput) => {
    const result = await record.execute(context, input);
    if (!result.ok) throw new Error(`${name} refused: ${result.error.code}`);
  };
  return [
    subscription({
      name: BUYER_TERMS_SUBSCRIBERS.registered,
      event: CustomerAccountRegistered,
      inbox: 'none',
      handle: ({ payload, occurredAt }, _delivery, context) =>
        run(BUYER_TERMS_SUBSCRIBERS.registered, context, {
          act: 'sign-up',
          accountId: payload.accountId,
          at: occurredAt,
        }),
    }),
    // The holder of an address that a stranger had signed up with agrees now, not then.
    subscription({
      name: BUYER_TERMS_SUBSCRIBERS.signedUpAgain,
      event: SignUpRepeated,
      inbox: 'none',
      handle: async ({ payload, occurredAt }, _delivery, context) => {
        if (payload.cause !== 'unverified-replaced') return;
        await run(BUYER_TERMS_SUBSCRIBERS.signedUpAgain, context, {
          act: 'sign-up-again',
          accountId: payload.accountId,
          at: occurredAt,
        });
      },
    }),
    subscription({
      name: BUYER_TERMS_SUBSCRIBERS.orderPaid,
      event: OrderPaid,
      inbox: 'none',
      handle: ({ payload }, _delivery, context) =>
        run(BUYER_TERMS_SUBSCRIBERS.orderPaid, context, { act: 'order', orderId: payload.orderId }),
    }),
  ];
}
