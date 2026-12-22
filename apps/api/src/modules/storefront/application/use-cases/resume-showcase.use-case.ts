import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_SHOWCASE_PUBLISH } from '../../contracts/permissions';
import { resumeShowcase } from '../showcase-flow';
import type { ShowcaseFailure, ShowcaseDetailView } from '../showcase-flow';
import type { StorefrontDependencies } from '../storefront-dependencies';

/** `storefront.resume-showcase`: A platform admin resumes a paused showcase (protected key). */
export class ResumeStorefrontShowcase extends UseCase<
  { readonly showcase: unknown },
  ShowcaseDetailView,
  ShowcaseFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.resume-showcase',
    rule: { kind: 'permissions', allOf: [STOREFRONT_SHOWCASE_PUBLISH.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: StorefrontDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: { readonly showcase: unknown }) {
    return resumeShowcase(this.deps, context, input);
  }
}
