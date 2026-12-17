import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_APPEARANCE_MANAGE } from '../../contracts/permissions';
import { saveSiteLogo, type SiteLogoView, type SiteLogoFailure } from '../site-logo/site-logo-flow';
import type { SiteLogoDependencies } from '../storefront-dependencies';

/** `storefront.save-site-logo`: an admin saves which picture each logo slot shows, the footer switch and the alt text; buyers see it at once. Key `storefront.appearance.manage`. Insert-only versions: a save from an old version is refused as a conflict. Audited. */
export class SaveStorefrontLogo extends UseCase<unknown, SiteLogoView, SiteLogoFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.save-site-logo',
    rule: { kind: 'permissions', allOf: [STOREFRONT_APPEARANCE_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SiteLogoDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: unknown) {
    return saveSiteLogo(this.deps, context, input);
  }
}
