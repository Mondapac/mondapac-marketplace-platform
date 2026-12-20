import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { CATALOG_OWN_PRODUCT_EDIT } from '../../contracts/permissions';
import {
  lookUpFoodBarcode,
  type FoodBarcodeDependencies,
  type FoodBarcodeFailure,
  type FoodBarcodeResult,
} from '../food-barcode.flow';

export type { FoodBarcodeResult } from '../food-barcode.flow';
/**
 * `catalog.own-food-barcode-lookup` (diet and allergen plan 8b, DA2 part 5): a seller gives a pack's
 * GTIN and gets a draft of the Food facts card from the open product database (Open Food Facts,
 * ODbL), with the source named, to check. Nothing is stored or changed: the form keeps a value only
 * when the seller saves it. Rule: `catalog.own-product.edit`; refused in an acting-as session.
 */
export class OwnFoodBarcodeLookup extends UseCase<
  { readonly gtin?: unknown },
  FoodBarcodeResult,
  FoodBarcodeFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.own-food-barcode-lookup',
    rule: { kind: 'permissions', allOf: [CATALOG_OWN_PRODUCT_EDIT.key] },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: FoodBarcodeDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: { readonly gtin?: unknown },
  ): Promise<Result<FoodBarcodeResult, FoodBarcodeFailure>> {
    return lookUpFoodBarcode(this.deps, context, input?.gtin);
  }
}
