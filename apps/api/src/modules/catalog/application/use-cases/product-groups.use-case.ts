import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  productGroups,
  type ProductGroupsAnswer,
  type ProductGroupsDependencies,
  type ProductGroupsFailure,
  type ProductGroupsInput,
} from '../product-groups-flow';

/**
 * `productGroups` (marketing plan PR 2.1): which categories and which brand each requested product
 * is in, at most 200 products, for promotions aimed at a category or a brand. Rule `anonymous`:
 * ids a buyer sees on the product page.
 */
export class ProductGroupsQuery extends UseCase<
  ProductGroupsInput,
  ProductGroupsAnswer,
  ProductGroupsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.product-groups',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ProductGroupsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: ProductGroupsInput) {
    return productGroups(this.deps, context, input);
  }
}
