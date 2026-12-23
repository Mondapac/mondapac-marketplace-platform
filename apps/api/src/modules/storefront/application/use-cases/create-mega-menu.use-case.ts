import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_MEGA_MENU_EDIT } from '../../contracts/permissions';
import {
  createMegaMenu,
  type MegaMenuAdminView,
  type MegaMenuFailure,
} from '../mega-menu/mega-menu-flow';
import type { MegaMenuDependencies } from '../storefront-dependencies';

/** `storefront.create-mega-menu`: An editor adds a mega menu: empty, from the category tree or as a copy. A draft until published. Audited. Key `storefront.mega-menu.edit`. */
export class CreateStorefrontMegaMenu extends UseCase<unknown, MegaMenuAdminView, MegaMenuFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.create-mega-menu',
    rule: { kind: 'permissions', allOf: [STOREFRONT_MEGA_MENU_EDIT.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MegaMenuDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: unknown) {
    return createMegaMenu(this.deps, context, input);
  }
}
