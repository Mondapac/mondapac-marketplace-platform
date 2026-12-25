import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { HandPickedProducts } from '../../contracts/storefront.facade';
import { handPickedProducts } from '../hand-picked-products-flow';
import type { StorefrontDependencies } from '../storefront-dependencies';

/**
 * `storefront.view-hand-picked-products`: the products of up to 50 hand-picked showcases, for the
 * discounts of a buyer's cart (rule `anonymous`: product ids only, no name, window or state). It
 * also answers for a published showcase that is paused or outside its window, so it must never get
 * a controller. In-process only.
 */
export class ViewHandPickedProducts extends UseCase<
  { readonly ids: readonly string[] },
  HandPickedProducts,
  never
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.view-hand-picked-products',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: StorefrontDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: { readonly ids: readonly string[] }) {
    return handPickedProducts(this.deps, context, input);
  }
}
