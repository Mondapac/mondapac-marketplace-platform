import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_MEGA_MENU_READ } from '../../contracts/permissions';
import {
  listMegaMenus,
  type MegaMenuFailure,
  type MegaMenuListView,
} from '../mega-menu/mega-menu-flow';
import type { MegaMenuDependencies } from '../storefront-dependencies';

/** `storefront.list-mega-menus`: The mega menus of the Market that are not archived (at most 30). Key `storefront.mega-menu.read`. */
export class ListStorefrontMegaMenus extends UseCase<void, MegaMenuListView, MegaMenuFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.list-mega-menus',
    rule: { kind: 'permissions', allOf: [STOREFRONT_MEGA_MENU_READ.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MegaMenuDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return listMegaMenus(this.deps, context);
  }
}
