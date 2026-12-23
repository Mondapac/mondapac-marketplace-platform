import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_NAVIGATION_EDIT } from '../../contracts/permissions';
import {
  restoreSiteMenuVersion,
  type SiteMenuAdminView,
  type SiteMenuFailure,
} from '../site-menu/site-menu-flow';
import type { SiteMenuChange } from '../site-menu/site-menu-inputs';
import type { SiteMenuDependencies } from '../storefront-dependencies';

/** `storefront.restore-site-menu-version`: An editor copies an earlier published version of a site menu into its draft; it is published like any draft. Audited. Key `storefront.navigation.edit`. */
export class RestoreStorefrontSiteMenuVersion extends UseCase<
  SiteMenuChange,
  SiteMenuAdminView,
  SiteMenuFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.restore-site-menu-version',
    rule: { kind: 'permissions', allOf: [STOREFRONT_NAVIGATION_EDIT.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SiteMenuDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: SiteMenuChange) {
    return restoreSiteMenuVersion(this.deps, context, input.menu, input.body);
  }
}
