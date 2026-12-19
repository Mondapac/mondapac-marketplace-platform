import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  saveFoodPreferences,
  type FoodPreferencesDependencies,
  type FoodPreferencesFailure,
  type FoodPreferencesInput,
  type FoodPreferencesAnswer,
} from '../food-preferences-flow';

/** `customers.save-food-preferences`: The customer saves their food preferences with explicit consent (rule `own-resources`). */
export class SaveFoodPreferences extends UseCase<
  FoodPreferencesInput,
  FoodPreferencesAnswer,
  FoodPreferencesFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'customers.save-food-preferences',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: FoodPreferencesDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: FoodPreferencesInput) {
    return saveFoodPreferences(this.deps, context, input);
  }
}
