import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_MEGA_MENU_PUBLISH } from '../../contracts/permissions';
import type { MegaMenuFailure } from '../mega-menu/mega-menu-flow';
import { saveMegaMenuPages, type MenuPagesView } from '../mega-menu/mega-menu-settings-flow';
import type { MegaMenuDependencies } from '../storefront-dependencies';

/** `storefront.save-mega-menu-pages`: A platform admin gives pages another menu, none, or the default again. Audited. Key `storefront.mega-menu.publish`. */
export class SaveStorefrontMegaMenuPages extends UseCase<unknown, MenuPagesView, MegaMenuFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.save-mega-menu-pages',
    rule: { kind: 'permissions', allOf: [STOREFRONT_MEGA_MENU_PUBLISH.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MegaMenuDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: unknown) {
    return saveMegaMenuPages(this.deps, context, input);
  }
}
