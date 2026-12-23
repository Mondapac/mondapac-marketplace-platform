import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_PAGE_READ } from '../../contracts/permissions';
import {
  viewSiteMenu,
  type SiteMenuAdminView,
  type SiteMenuFailure,
} from '../site-menu/site-menu-flow';
import type { SiteMenuRef } from '../site-menu/site-menu-inputs';
import type { SiteMenuDependencies } from '../storefront-dependencies';

/** `storefront.view-site-menu`: One site menu: its draft, what is published, each entry's link status, blocked-word warnings and the published versions. Key `storefront.page.read`. */
export class ViewStorefrontSiteMenu extends UseCase<
  SiteMenuRef,
  SiteMenuAdminView,
  SiteMenuFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.view-site-menu',
    rule: { kind: 'permissions', allOf: [STOREFRONT_PAGE_READ.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SiteMenuDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: SiteMenuRef) {
    return viewSiteMenu(this.deps, context, input.menu);
  }
}
