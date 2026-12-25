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
import type { SettleCancelledCredit } from '../../application/use-cases/settle-cancelled-credit.use-case';
import { cancelledCreditSubscriptions } from './cancelled-credit.subscriptions';

const ORDER = '0197a000-0000-7000-8000-000000000001';

describe('ordering.settle-cancelled-credit', () => {
  const deliver = async (answer: unknown) => {
    const execute = jest.fn().mockResolvedValue(answer);
    const [settling] = cancelledCreditSubscriptions({
      execute,
    } as unknown as SettleCancelledCredit);
    const delivery: EventDelivery = {
      eventId: ORDER as Id<'event'>,
      subscriber: settling!.name,
      attempt: 1,
    };
    const context = {} as SubscriberContext;
    const done = await settling!
      .handle({ payload: { orderId: ORDER } } as ConsumedEnvelope, delivery, context)
      .then(
        () => 'returned',
        (error: Error) => error.message,
      );
    expect(execute).toHaveBeenCalledWith(context, { orderId: ORDER });
    return { done, delivered: isDeliveredWithoutInbox(delivery) };
  };

  it.each(['released', 'returned', 'nothing'])(
    'finishes the delivery when the credit is settled (%s), so it is not sent again',
    async (outcome) => {
      expect(await deliver(ok(outcome))).toEqual({ done: 'returned', delivered: true });
    },
  );

  it('leaves the delivery open when the wallet did not answer, so it is sent again', async () => {
    expect(await deliver(err({ code: 'wallet.unavailable' }))).toEqual({
      done: 'ordering.settle-cancelled-credit refused: wallet.unavailable',
      delivered: false,
    });
  });
});
