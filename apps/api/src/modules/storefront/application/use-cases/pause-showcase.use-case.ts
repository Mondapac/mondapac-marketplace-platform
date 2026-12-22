import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_SHOWCASE_PAUSE } from '../../contracts/permissions';
import { pauseShowcase } from '../showcase-flow';
import type { ShowcaseFailure, ShowcaseDetailView } from '../showcase-flow';
import type { StorefrontDependencies } from '../storefront-dependencies';

/** `storefront.pause-showcase`: An editor pauses a live showcase: every page stops showing it at once. */
export class PauseStorefrontShowcase extends UseCase<
  { readonly showcase: unknown },
  ShowcaseDetailView,
  ShowcaseFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.pause-showcase',
    rule: { kind: 'permissions', allOf: [STOREFRONT_SHOWCASE_PAUSE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: StorefrontDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: { readonly showcase: unknown }) {
    return pauseShowcase(this.deps, context, input);
  }
}
