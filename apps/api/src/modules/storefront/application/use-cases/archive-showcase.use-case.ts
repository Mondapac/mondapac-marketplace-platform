import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_SHOWCASE_PUBLISH } from '../../contracts/permissions';
import { archiveShowcase } from '../showcase-flow';
import type { ShowcaseFailure, ShowcaseDetailView } from '../showcase-flow';
import type { StorefrontDependencies } from '../storefront-dependencies';

/** `storefront.archive-showcase`: A platform admin archives a showcase that no published page shows (protected key). */
export class ArchiveStorefrontShowcase extends UseCase<
  { readonly showcase: unknown },
  ShowcaseDetailView,
  ShowcaseFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.archive-showcase',
    rule: { kind: 'permissions', allOf: [STOREFRONT_SHOWCASE_PUBLISH.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: StorefrontDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: { readonly showcase: unknown }) {
    return archiveShowcase(this.deps, context, input);
  }
}
