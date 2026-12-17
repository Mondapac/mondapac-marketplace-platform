import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_APPEARANCE_VIEW } from '../../contracts/permissions';
import {
  viewAdminSiteLogo,
  type SiteLogoView,
  type SiteLogoFailure,
} from '../site-logo/site-logo-flow';
import type { SiteLogoDependencies } from '../storefront-dependencies';

/** `storefront.view-site-logo`: the logo settings in force and the pictures they name, for the admin tab. Key `storefront.appearance.view`. */
export class ViewStorefrontLogo extends UseCase<void, SiteLogoView, SiteLogoFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.view-site-logo',
    rule: { kind: 'permissions', allOf: [STOREFRONT_APPEARANCE_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SiteLogoDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return viewAdminSiteLogo(this.deps, context);
  }
}
