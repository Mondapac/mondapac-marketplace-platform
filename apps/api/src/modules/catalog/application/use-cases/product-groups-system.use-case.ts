import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  productGroups,
  type ProductGroupsAnswer,
  type ProductGroupsDependencies,
  type ProductGroupsFailure,
  type ProductGroupsInput,
} from '../product-groups-flow';

/** `productGroups` for the system actor, which the `anonymous` rule never admits. */
export class ProductGroupsSystemQuery extends UseCase<
  ProductGroupsInput,
  ProductGroupsAnswer,
  ProductGroupsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.product-groups-system',
    rule: { kind: 'system' },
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
