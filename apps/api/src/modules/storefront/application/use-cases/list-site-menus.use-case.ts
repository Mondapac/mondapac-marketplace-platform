import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_PAGE_READ } from '../../contracts/permissions';
import {
  listSiteMenus,
  type SiteMenuListView,
  type SiteMenuFailure,
} from '../site-menu/site-menu-flow';
import type { SiteMenuDependencies } from '../storefront-dependencies';

/** `storefront.list-site-menus`: The site's two menus, the left menu and the Browse menu: status, what each holds and who changed it last. Key `storefront.page.read`. */
export class ListStorefrontSiteMenus extends UseCase<void, SiteMenuListView, SiteMenuFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.list-site-menus',
    rule: { kind: 'permissions', allOf: [STOREFRONT_PAGE_READ.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SiteMenuDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return listSiteMenus(this.deps, context);
  }
}
