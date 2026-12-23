import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_MEGA_MENU_EDIT } from '../../contracts/permissions';
import {
  listMenuPages,
  type MegaMenuFailure,
  type MenuPageChoicesView,
} from '../mega-menu/mega-menu-flow';
import type { MegaMenuDependencies } from '../storefront-dependencies';

/** `storefront.list-mega-menu-pages`: The pages a menu entry may go to, for the picker. Needs edit, not read: it names unpublished landing pages. Key `storefront.mega-menu.edit`. */
export class ListStorefrontMegaMenuPages extends UseCase<
  unknown,
  MenuPageChoicesView,
  MegaMenuFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.list-mega-menu-pages',
    rule: { kind: 'permissions', allOf: [STOREFRONT_MEGA_MENU_EDIT.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MegaMenuDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: unknown) {
    return listMenuPages(this.deps, context, input);
  }
}
