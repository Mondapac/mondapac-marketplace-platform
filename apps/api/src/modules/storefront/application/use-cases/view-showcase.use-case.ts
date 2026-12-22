import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_SHOWCASE_READ } from '../../contracts/permissions';
import { viewShowcase } from '../showcase-flow';
import type { ShowcaseFailure, ShowcaseDetailView } from '../showcase-flow';
import type { StorefrontDependencies } from '../storefront-dependencies';

/** `storefront.view-showcase`: An admin reads a showcase: its draft, live version, checks, versions and the pages it is on. */
export class ViewStorefrontShowcase extends UseCase<
  { readonly showcase: unknown },
  ShowcaseDetailView,
  ShowcaseFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.view-showcase',
    rule: { kind: 'permissions', allOf: [STOREFRONT_SHOWCASE_READ.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: StorefrontDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: { readonly showcase: unknown }) {
    return viewShowcase(this.deps, context, input);
  }
}

export type {
  ShowcaseDetailView,
  ShowcaseSummaryView,
  ShowcaseVersionView,
} from '../showcase-flow';
