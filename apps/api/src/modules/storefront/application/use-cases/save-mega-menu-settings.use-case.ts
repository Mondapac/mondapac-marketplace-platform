import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_MEGA_MENU_PUBLISH } from '../../contracts/permissions';
import type { MegaMenuFailure } from '../mega-menu/mega-menu-flow';
import {
  saveMegaMenuSettings,
  type MegaMenuSettingsView,
} from '../mega-menu/mega-menu-settings-flow';
import type { MegaMenuDependencies } from '../storefront-dependencies';

/** `storefront.save-mega-menu-settings`: A platform admin sets the switch and the default menu. Audited. Key `storefront.mega-menu.publish`. */
export class SaveStorefrontMegaMenuSettings extends UseCase<
  unknown,
  MegaMenuSettingsView,
  MegaMenuFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.save-mega-menu-settings',
    rule: { kind: 'permissions', allOf: [STOREFRONT_MEGA_MENU_PUBLISH.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MegaMenuDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: unknown) {
    return saveMegaMenuSettings(this.deps, context, input);
  }
}
