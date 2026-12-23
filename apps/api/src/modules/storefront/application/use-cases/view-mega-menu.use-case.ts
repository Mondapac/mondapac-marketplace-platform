import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_MEGA_MENU_READ } from '../../contracts/permissions';
import {
  type MegaMenuAdminView,
  type MegaMenuFailure,
  viewMegaMenu,
} from '../mega-menu/mega-menu-flow';
import type { MegaMenuRef } from '../mega-menu/mega-menu-inputs';
import type { MegaMenuDependencies } from '../storefront-dependencies';

/** `storefront.view-mega-menu`: One mega menu for the editor: draft, what buyers see, each entry's status now, what a publish still lacks and the published versions. Key `storefront.mega-menu.read`. */
export class ViewStorefrontMegaMenu extends UseCase<
  MegaMenuRef,
  MegaMenuAdminView,
  MegaMenuFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.view-mega-menu',
    rule: { kind: 'permissions', allOf: [STOREFRONT_MEGA_MENU_READ.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MegaMenuDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: MegaMenuRef) {
    return viewMegaMenu(this.deps, context, input.id);
  }
}
