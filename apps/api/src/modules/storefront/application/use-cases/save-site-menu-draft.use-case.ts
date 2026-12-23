import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_NAVIGATION_EDIT } from '../../contracts/permissions';
import {
  saveSiteMenuDraft,
  type SiteMenuAdminView,
  type SiteMenuFailure,
} from '../site-menu/site-menu-flow';
import type { SiteMenuChange } from '../site-menu/site-menu-inputs';
import type { SiteMenuDependencies } from '../storefront-dependencies';

/** `storefront.save-site-menu-draft`: An editor saves one whole site menu as its draft; buyers see nothing until it is published. A stale `expectedVersion` is a conflict; a menu still edited in the older form is refused. Audited. Key `storefront.navigation.edit`. */
export class SaveStorefrontSiteMenuDraft extends UseCase<
  SiteMenuChange,
  SiteMenuAdminView,
  SiteMenuFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.save-site-menu-draft',
    rule: { kind: 'permissions', allOf: [STOREFRONT_NAVIGATION_EDIT.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SiteMenuDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: SiteMenuChange) {
    return saveSiteMenuDraft(this.deps, context, input.menu, input.body);
  }
}
