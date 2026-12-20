import {
  subscription,
  type RegisteredSubscription,
} from '../../../../platform/events/event-subscriptions';
import type { DietReviewIntake } from '../../application/use-cases/diet-review-intake.use-case';
import { ProductRevisionPublished } from '../../domain/events';

/** The subscriber name: also the `handler` of `catalog.inbox`. */
export const DIET_REVIEW_INTAKE = 'catalog.diet-review-intake';

/**
 * Catalog's own subscription to `catalog.product-revision-published.v1` (diet and allergen DA2):
 * an entry adapter only. The product id and the Market's system-actor context go to the one
 * `system` use case, which reads the product's current published revision. A refusal throws, so
 * the delivery is retried and, after its last attempt, dead-lettered with an alert.
 */
export function dietReviewSubscriptions(intake: DietReviewIntake): RegisteredSubscription[] {
  return [
    subscription({
      name: DIET_REVIEW_INTAKE,
      event: ProductRevisionPublished,
      handle: async (event, _delivery, context) => {
        const result = await intake.execute(context, { productId: event.payload.productId });
        if (!result.ok) throw new Error(`${DIET_REVIEW_INTAKE} refused: ${result.error.code}`);
      },
    }),
  ];
}
