import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { HandPickedProducts } from '../../contracts/storefront.facade';
import { handPickedProducts } from '../hand-picked-products-flow';
import type { StorefrontDependencies } from '../storefront-dependencies';

/**
 * `storefront.view-hand-picked-products-system`: `handPickedProducts` for the system actor (the
 * `anonymous` rule never admits it). Same read, same answer. In-process only.
 */
export class ViewHandPickedProductsSystem extends UseCase<
  { readonly ids: readonly string[] },
  HandPickedProducts,
  never
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.view-hand-picked-products-system',
    rule: { kind: 'system' },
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
