import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  viewFoodPreferences,
  type FoodPreferencesDependencies,
  type FoodPreferencesFailure,
  type FoodPreferencesAnswer,
} from '../food-preferences-flow';

export type { FoodPreferencesAnswer };

/** `customers.view-food-preferences`: The customer reads their own food preferences (rule `own-resources`). */
export class ViewFoodPreferences extends UseCase<
  Record<string, never>,
  FoodPreferencesAnswer,
  FoodPreferencesFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'customers.view-food-preferences',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: FoodPreferencesDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return viewFoodPreferences(this.deps, context);
  }
}
