import { err } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { CATALOG_OWN_PRODUCT_VIEW } from '../../contracts/permissions';
import {
  readFoodVerification,
  type FoodVerificationDependencies,
  type FoodVerificationFailure,
  type FoodVerificationView,
} from '../diet-review/food-verification-flow';

/**
 * `catalog.own-food-verification` (diet and allergen DA2 part 4): the "last verified" date of the food facts of one of the seller's own published products, when the yearly
 * confirmation is due, and the fingerprint a confirmation names. Another seller's product is not found.
 */
export class OwnFoodVerification extends UseCase<
  unknown,
  FoodVerificationView,
  FoodVerificationFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.own-food-verification',
    rule: { kind: 'permissions', allOf: [CATALOG_OWN_PRODUCT_VIEW.key] },
    whenSellerNotApproved: 'deny',
    whenActingAs: 'allow',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: FoodVerificationDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: unknown,
  ): Promise<Result<FoodVerificationView, FoodVerificationFailure>> {
    const { actor } = context;
    if (
      actor.kind !== 'authenticated' ||
      actor.population !== 'seller' ||
      actor.sellerId === null
    ) {
      return Promise.resolve(err({ code: 'access.denied' }));
    }
    return readFoodVerification(this.deps, context, { sellerId: actor.sellerId }, input);
  }
}
