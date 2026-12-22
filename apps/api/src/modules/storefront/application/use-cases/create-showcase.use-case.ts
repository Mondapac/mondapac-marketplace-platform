import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_SHOWCASE_EDIT } from '../../contracts/permissions';
import { createShowcase } from '../showcase-flow';
import type { ShowcaseFailure, ShowcaseDetailView } from '../showcase-flow';
import type { StorefrontDependencies } from '../storefront-dependencies';

/** `storefront.create-showcase`: An editor creates a showcase (a draft) of products, brands or categories. */
export class CreateStorefrontShowcase extends UseCase<
  unknown,
  ShowcaseDetailView,
  ShowcaseFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.create-showcase',
    rule: { kind: 'permissions', allOf: [STOREFRONT_SHOWCASE_EDIT.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: StorefrontDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: unknown) {
    return createShowcase(this.deps, context, input);
  }
}
