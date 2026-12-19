import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  ownFoodPreferences,
  type FoodPreferencesDependencies,
  type OwnFoodPreferencesRefusal,
  type OwnFoodPreferences,
} from '../food-preferences-flow';

/** `customers.read-own-food-preferences`: Another module reads the signed-in customer's own food preferences; a customer session only (rule `own-resources`). */
export class ReadOwnFoodPreferences extends UseCase<
  Record<string, never>,
  OwnFoodPreferences,
  OwnFoodPreferencesRefusal
> {
  static override readonly access: AccessDeclaration = {
    name: 'customers.read-own-food-preferences',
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
    return ownFoodPreferences(this.deps, context);
  }
}
