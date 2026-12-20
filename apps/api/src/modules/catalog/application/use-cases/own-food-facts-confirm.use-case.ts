import { err } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { CATALOG_OWN_PRODUCT_EDIT } from '../../contracts/permissions';
import { isActingAsSession } from '../acting-as';
import {
  confirmFoodFacts,
  type FoodVerificationDependencies,
  type FoodVerificationFailure,
  type FoodVerificationView,
} from '../diet-review/food-verification-flow';

/**
 * `catalog.own-food-facts-confirm` (diet and allergen DA2 part 4): the seller confirms that the food facts of one of their own published products are still
 * correct ("Still correct?", the yearly reminder). Never in an acting-as session: the confirmation is
 * the seller's own statement.
 */
export class OwnFoodFactsConfirm extends UseCase<
  unknown,
  FoodVerificationView,
  FoodVerificationFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.own-food-facts-confirm',
    rule: { kind: 'permissions', allOf: [CATALOG_OWN_PRODUCT_EDIT.key] },
    whenSellerNotApproved: 'deny',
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
    if (isActingAsSession(actor)) return Promise.resolve(err({ code: 'access.denied' }));
    return confirmFoodFacts(
      this.deps,
      context,
      { sellerId: actor.sellerId },
      actor.accountId,
      input,
    );
  }
}
