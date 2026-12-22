import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { CatalogUnavailable } from '../../contracts/catalog.facade';
import {
  readPickedProducts,
  type PickedProductsDependencies,
  type PickedProductsInput,
} from '../products/picked-products-read';

/** `pickedProducts` for search's showcase health job: rule `system`, the same answer. */
export class PickedProductsSystemQuery extends UseCase<
  PickedProductsInput,
  readonly Id<'Product'>[],
  CatalogUnavailable
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.picked-products-system',
    rule: { kind: 'system' },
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
