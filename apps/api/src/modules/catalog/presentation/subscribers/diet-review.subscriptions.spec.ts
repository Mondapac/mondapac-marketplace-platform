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
import type { DietReviewIntake } from '../../application/use-cases/diet-review-intake.use-case';
import type { FoodVerificationIntake } from '../../application/use-cases/food-verification-intake.use-case';
import { dietReviewSubscriptions } from './diet-review.subscriptions';

const PRODUCT = '0197a000-0000-7000-8000-000000000001';

describe.each([
  ['catalog.diet-review-intake', 0],
  ['catalog.food-verification-intake', 1],
])('%s', (name, index) => {
  const deliver = async (answer: unknown) => {
    const execute = jest.fn().mockResolvedValue(answer);
    const useCase = { execute } as unknown;
    const subscriber = dietReviewSubscriptions(
      useCase as DietReviewIntake,
      useCase as FoodVerificationIntake,
    )[index]!;
    expect(subscriber.name).toBe(name);
    const delivery: EventDelivery = {
      eventId: PRODUCT as Id<'event'>,
      subscriber: name,
      attempt: 1,
    };
    const context = {} as SubscriberContext;
    const done = await subscriber
      .handle({ payload: { productId: PRODUCT } } as ConsumedEnvelope, delivery, context)
      .then(
        () => 'returned',
        (error: Error) => error.message,
      );
    expect(execute).toHaveBeenCalledWith(context, { productId: PRODUCT });
    return { done, delivered: isDeliveredWithoutInbox(delivery) };
  };

  it('finishes the delivery, also for a product without food facts, so it is not sent again', async () => {
    expect(await deliver(ok({ code: 'any' }))).toEqual({ done: 'returned', delivered: true });
  });

  it('leaves the delivery open after a refusal, so it is sent again', async () => {
    expect(await deliver(err({ code: 'conflict.retry' }))).toEqual({
      done: `${name} refused: conflict.retry`,
      delivered: false,
    });
  });
});
