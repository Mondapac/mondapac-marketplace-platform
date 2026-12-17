import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  viewPublicSiteLogo,
  type SiteLogoView,
  type SiteLogoFailure,
} from '../site-logo/site-logo-flow';
import type { SiteLogoDependencies } from '../storefront-dependencies';

/** `storefront.view-public-site-logo`: what the buyer site header and footer show, with no session. Only pictures this Market's settings name; the footer picture only when the footer has its own. */
export class ViewPublicStorefrontLogo extends UseCase<void, SiteLogoView, SiteLogoFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.view-public-site-logo',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SiteLogoDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return viewPublicSiteLogo(this.deps, context);
  }
}
