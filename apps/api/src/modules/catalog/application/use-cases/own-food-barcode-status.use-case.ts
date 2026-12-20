import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { CATALOG_OWN_PRODUCT_EDIT } from '../../contracts/permissions';
import {
  foodBarcodeStatus,
  type FoodBarcodeDependencies,
  type FoodBarcodeFailure,
  type FoodBarcodeStatus,
} from '../food-barcode.flow';

export type { FoodBarcodeStatus } from '../food-barcode.flow';
/**
 * `catalog.own-food-barcode-status` (diet and allergen plan 8b, DA2 part 5): whether "Look up
 * barcode" is offered to this seller now: the Market's `food-entry-barcode` setting (off while the
 * data licence is not cleared) and the stack's User-Agent for the database. Rule:
 * `catalog.own-product.edit`; never offered in an acting-as session.
 */
export class OwnFoodBarcodeStatus extends UseCase<
  Record<string, never>,
  FoodBarcodeStatus,
  FoodBarcodeFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.own-food-barcode-status',
    rule: { kind: 'permissions', allOf: [CATALOG_OWN_PRODUCT_EDIT.key] },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: FoodBarcodeDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext): Promise<Result<FoodBarcodeStatus, FoodBarcodeFailure>> {
    return foodBarcodeStatus(this.deps, context);
  }
}
