import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_SHOWCASE_PUBLISH } from '../../contracts/permissions';
import { changeShowcaseWindow } from '../showcase-flow';
import type { ShowcaseFailure, ShowcaseDetailView } from '../showcase-flow';
import type { StorefrontDependencies } from '../storefront-dependencies';

/** `storefront.change-showcase-window`: A platform admin changes a showcase's window (protected key). */
export class ChangeStorefrontShowcaseWindow extends UseCase<
  { readonly showcase: unknown; readonly body: unknown },
  ShowcaseDetailView,
  ShowcaseFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.change-showcase-window',
    rule: { kind: 'permissions', allOf: [STOREFRONT_SHOWCASE_PUBLISH.key] },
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
    return changeShowcaseWindow(this.deps, context, input);
  }
}
