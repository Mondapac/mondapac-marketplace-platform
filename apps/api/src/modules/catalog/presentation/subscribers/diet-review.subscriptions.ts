import { deliveredWithoutInbox } from '../../../../platform/events/event-delivery';
import {
  subscription,
  type RegisteredSubscription,
} from '../../../../platform/events/event-subscriptions';
import type { DietReviewIntake } from '../../application/use-cases/diet-review-intake.use-case';
import type { FoodVerificationIntake } from '../../application/use-cases/food-verification-intake.use-case';
import { ProductRevisionPublished } from '../../domain/events';

/** The subscriber name: also the `handler` of `catalog.inbox`. */
export const DIET_REVIEW_INTAKE = 'catalog.diet-review-intake';
/** DA2 part 4: the "last verified" date of the published food facts. */
export const FOOD_VERIFICATION_INTAKE = 'catalog.food-verification-intake';

/**
 * Catalog's own subscriptions to `catalog.product-revision-published.v1` (diet and allergen DA2):
 * the Diet review intake and (part 4) the "last verified" date. Entry adapters only: the product
 * id and the Market's system-actor context go to one `system` use case each, which reads the
 * product's current published revision. A refusal throws, so
 * the delivery is retried and, after its last attempt, dead-lettered with an alert.
 */
export function dietReviewSubscriptions(
  intake: DietReviewIntake,
  verification: FoodVerificationIntake,
): RegisteredSubscription[] {
  return [
    subscription({
      name: DIET_REVIEW_INTAKE,
      event: ProductRevisionPublished,
      handle: async (event, delivery, context) => {
        const result = await intake.execute(context, { productId: event.payload.productId });
        if (!result.ok) throw new Error(`${DIET_REVIEW_INTAKE} refused: ${result.error.code}`);
        // Both use cases may run again for one event with the same end, so none keeps an inbox row.
        deliveredWithoutInbox(delivery);
      },
    }),
    subscription({
      name: FOOD_VERIFICATION_INTAKE,
      event: ProductRevisionPublished,
      handle: async (event, delivery, context) => {
        const result = await verification.execute(context, {
          productId: event.payload.productId,
        });
        if (!result.ok) {
          throw new Error(`${FOOD_VERIFICATION_INTAKE} refused: ${result.error.code}`);
        }
        deliveredWithoutInbox(delivery);
      },
    }),
  ];
}
