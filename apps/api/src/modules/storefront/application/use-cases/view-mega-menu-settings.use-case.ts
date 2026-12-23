import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_MEGA_MENU_READ } from '../../contracts/permissions';
import type { MegaMenuFailure } from '../mega-menu/mega-menu-flow';
import {
  viewMegaMenuSettings,
  type MegaMenuSettingsView,
} from '../mega-menu/mega-menu-settings-flow';
import type { MegaMenuDependencies } from '../storefront-dependencies';

/** `storefront.view-mega-menu-settings`: The mega menu switch, the default menu and the published menus. Key `storefront.mega-menu.read`. */
export class ViewStorefrontMegaMenuSettings extends UseCase<
  void,
  MegaMenuSettingsView,
  MegaMenuFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.view-mega-menu-settings',
    rule: { kind: 'permissions', allOf: [STOREFRONT_MEGA_MENU_READ.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MegaMenuDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return viewMegaMenuSettings(this.deps, context);
  }
}
