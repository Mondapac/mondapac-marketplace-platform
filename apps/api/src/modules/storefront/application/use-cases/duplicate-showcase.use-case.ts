import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_SHOWCASE_EDIT } from '../../contracts/permissions';
import { duplicateShowcase } from '../showcase-flow';
import type { ShowcaseFailure, ShowcaseDetailView } from '../showcase-flow';
import type { StorefrontDependencies } from '../storefront-dependencies';

/** `storefront.duplicate-showcase`: An editor copies a showcase into a new draft that is placed on no page. */
export class DuplicateStorefrontShowcase extends UseCase<
  { readonly showcase: unknown },
  ShowcaseDetailView,
  ShowcaseFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.duplicate-showcase',
    rule: { kind: 'permissions', allOf: [STOREFRONT_SHOWCASE_EDIT.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: StorefrontDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: { readonly showcase: unknown }) {
    return duplicateShowcase(this.deps, context, input);
  }
}
