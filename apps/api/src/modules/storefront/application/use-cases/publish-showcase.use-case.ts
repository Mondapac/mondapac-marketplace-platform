import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_SHOWCASE_PUBLISH } from '../../contracts/permissions';
import { publishShowcase } from '../showcase-flow';
import type { ShowcaseFailure, ShowcaseDetailView } from '../showcase-flow';
import type { StorefrontDependencies } from '../storefront-dependencies';

/** `storefront.publish-showcase`: A platform admin publishes the showcase draft they reviewed (protected key). */
export class PublishStorefrontShowcase extends UseCase<
  { readonly showcase: unknown; readonly body: unknown },
  ShowcaseDetailView,
  ShowcaseFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.publish-showcase',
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
    return publishShowcase(this.deps, context, input);
  }
}
