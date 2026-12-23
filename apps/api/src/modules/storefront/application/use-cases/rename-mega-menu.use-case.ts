import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_MEGA_MENU_EDIT } from '../../contracts/permissions';
import {
  type MegaMenuAdminView,
  type MegaMenuFailure,
  renameMegaMenu,
} from '../mega-menu/mega-menu-flow';
import type { MegaMenuChange } from '../mega-menu/mega-menu-inputs';
import type { MegaMenuDependencies } from '../storefront-dependencies';

/** `storefront.rename-mega-menu`: An editor renames a mega menu; buyers never see the name. Audited. Key `storefront.mega-menu.edit`. */
export class RenameStorefrontMegaMenu extends UseCase<
  MegaMenuChange,
  MegaMenuAdminView,
  MegaMenuFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.rename-mega-menu',
    rule: { kind: 'permissions', allOf: [STOREFRONT_MEGA_MENU_EDIT.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MegaMenuDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: MegaMenuChange) {
    return renameMegaMenu(this.deps, context, input.id, input.body);
  }
}
