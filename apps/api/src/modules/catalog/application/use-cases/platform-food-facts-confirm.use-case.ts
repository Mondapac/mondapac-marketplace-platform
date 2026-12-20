import { err } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { CATALOG_PLATFORM_PRODUCT_EDIT } from '../../contracts/permissions';
import { isActingAsSession } from '../acting-as';
import {
  confirmFoodFacts,
  type FoodVerificationDependencies,
  type FoodVerificationFailure,
  type FoodVerificationView,
} from '../diet-review/food-verification-flow';

/**
 * `catalog.platform-food-facts-confirm` (diet and allergen DA2 part 4): an admin who edits PLATFORM products confirms that a PLATFORM product's food facts are still
 * correct. Never in an acting-as session.
 */
export class PlatformFoodFactsConfirm extends UseCase<
  unknown,
  FoodVerificationView,
  FoodVerificationFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.platform-food-facts-confirm',
    rule: { kind: 'permissions', allOf: [CATALOG_PLATFORM_PRODUCT_EDIT.key] },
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
    if (isActingAsSession(actor)) return Promise.resolve(err({ code: 'access.denied' }));
    return confirmFoodFacts(this.deps, context, { platform: true }, actor.accountId, input);
  }
}
