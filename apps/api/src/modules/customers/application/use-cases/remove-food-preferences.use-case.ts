import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  removeFoodPreferences,
  type FoodPreferencesDependencies,
  type FoodPreferencesFailure,
  type FoodPreferencesAnswer,
} from '../food-preferences-flow';

/** `customers.remove-food-preferences`: The customer removes their food preferences and withdraws the consent (rule `own-resources`). */
export class RemoveFoodPreferences extends UseCase<
  Record<string, never>,
  FoodPreferencesAnswer,
  FoodPreferencesFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'customers.remove-food-preferences',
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
    return removeFoodPreferences(this.deps, context);
  }
}
