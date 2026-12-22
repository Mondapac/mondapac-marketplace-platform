import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_SHOWCASE_EDIT } from '../../contracts/permissions';
import { updateShowcaseDraft } from '../showcase-flow';
import type { ShowcaseFailure, ShowcaseDetailView } from '../showcase-flow';
import type { StorefrontDependencies } from '../storefront-dependencies';

/** `storefront.update-showcase-draft`: An editor saves a showcase's draft (settings and item lists), changed in place. */
export class UpdateStorefrontShowcaseDraft extends UseCase<
  { readonly showcase: unknown; readonly body: unknown },
  ShowcaseDetailView,
  ShowcaseFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.update-showcase-draft',
    rule: { kind: 'permissions', allOf: [STOREFRONT_SHOWCASE_EDIT.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: StorefrontDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: { readonly showcase: unknown; readonly body: unknown },
  ) {
    return updateShowcaseDraft(this.deps, context, input);
  }
}
