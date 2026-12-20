import { err } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { CATALOG_PRODUCT_VIEW } from '../../contracts/permissions';
import {
  readFoodVerification,
  type FoodVerificationDependencies,
  type FoodVerificationFailure,
  type FoodVerificationView,
} from '../diet-review/food-verification-flow';

/**
 * `catalog.platform-food-verification` (diet and allergen DA2 part 4): the "last verified" date of a PLATFORM product's food facts (admin). A SELLER product is not
 * found here: its seller confirms it.
 */
export class PlatformFoodVerification extends UseCase<
  unknown,
  FoodVerificationView,
  FoodVerificationFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.platform-food-verification',
    rule: { kind: 'permissions', allOf: [CATALOG_PRODUCT_VIEW.key] },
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
    if (actor.kind !== 'authenticated' || actor.population !== 'admin') {
      return Promise.resolve(err({ code: 'access.denied' }));
    }
    return readFoodVerification(this.deps, context, { platform: true }, input);
  }
}
