import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { CatalogUnavailable } from '../../contracts/catalog.facade';
import {
  readPickedProducts,
  type PickedProductsDependencies,
  type PickedProductsInput,
} from '../products/picked-products-read';

/** `catalog.picked-products`: the buyer read and the admin preview. Rule `anonymous`: ids only. */
export class PickedProductsQuery extends UseCase<
  PickedProductsInput,
  readonly Id<'Product'>[],
  CatalogUnavailable
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.picked-products',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PickedProductsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: PickedProductsInput,
  ): Promise<Result<readonly Id<'Product'>[], CatalogUnavailable>> {
    return readPickedProducts(this.deps, context, input);
  }
}
