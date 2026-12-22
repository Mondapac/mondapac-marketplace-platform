import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_SHOWCASE_READ } from '../../contracts/permissions';
import { countShowcases } from '../showcase-list-flow';
import type { ShowcaseListFailure, ShowcaseCounts } from '../showcase-list-flow';
import type { StorefrontDependencies } from '../storefront-dependencies';

/** `storefront.count-showcases`: An admin reads how many showcases each view of the list holds. */
export class CountStorefrontShowcases extends UseCase<
  { readonly query?: unknown },
  ShowcaseCounts,
  ShowcaseListFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.count-showcases',
    rule: { kind: 'permissions', allOf: [STOREFRONT_SHOWCASE_READ.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: StorefrontDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: { readonly query?: unknown }) {
    return countShowcases(this.deps, context, input);
  }
}
