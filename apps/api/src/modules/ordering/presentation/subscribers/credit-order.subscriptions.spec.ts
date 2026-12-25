import { err, ok } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import {
  isDeliveredWithoutInbox,
  type EventDelivery,
} from '../../../../platform/events/event-delivery';
import type {
  ConsumedEnvelope,
  SubscriberContext,
} from '../../../../platform/events/event-subscriptions';
import type { ConfirmCreditOrder } from '../../application/use-cases/confirm-credit-order.use-case';
import { creditOrderSubscriptions } from './credit-order.subscriptions';

const ORDER = '0197a000-0000-7000-8000-000000000001';

describe('ordering.confirm-credit-order', () => {
  const deliver = async (answer: unknown) => {
    const execute = jest.fn().mockResolvedValue(answer);
    const [confirming] = creditOrderSubscriptions({
      execute,
    } as unknown as ConfirmCreditOrder);
    const delivery: EventDelivery = {
      eventId: ORDER as Id<'event'>,
      subscriber: confirming!.name,
      attempt: 3,
    };
    const context = {} as SubscriberContext;
    const done = await confirming!
      .handle({ payload: { orderId: ORDER } } as ConsumedEnvelope, delivery, context)
      .then(
        () => 'returned',
        (error: Error) => error.message,
      );
    expect(execute).toHaveBeenCalledWith(context, { orderId: ORDER, attempt: 3 });
    return { done, delivered: isDeliveredWithoutInbox(delivery) };
  };

  it.each(['confirmed', 'already-confirmed', 'voided'])(
    'finishes the delivery when the order is settled (%s), so it is not sent again',
    async (outcome) => {
      expect(await deliver(ok(outcome))).toEqual({ done: 'returned', delivered: true });
    },
  );

  it('leaves the delivery open when a step must be tried again, so it is sent again', async () => {
    expect(await deliver(err({ code: 'ordering.try-again' }))).toEqual({
      done: 'ordering.confirm-credit-order refused: ordering.try-again',
      delivered: false,
    });
  });
});
