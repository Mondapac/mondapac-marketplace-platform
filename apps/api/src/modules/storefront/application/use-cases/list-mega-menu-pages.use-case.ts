import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_MEGA_MENU_READ } from '../../contracts/permissions';
import type { MegaMenuFailure } from '../mega-menu/mega-menu-flow';
import { listMegaMenuPages, type MenuPagesView } from '../mega-menu/mega-menu-settings-flow';
import type { MegaMenuDependencies } from '../storefront-dependencies';

/** `storefront.list-mega-menu-pages`: The pages a mega menu is given, or the choice of the named pages. Key `storefront.mega-menu.read`. */
export class ListStorefrontMegaMenuPages extends UseCase<unknown, MenuPagesView, MegaMenuFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.list-mega-menu-pages',
    rule: { kind: 'permissions', allOf: [STOREFRONT_MEGA_MENU_READ.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MegaMenuDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: unknown) {
    return listMegaMenuPages(this.deps, context, input);
  }
}
