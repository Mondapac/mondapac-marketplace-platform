import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_MEGA_MENU_PUBLISH } from '../../contracts/permissions';
import type { MegaMenuFailure } from '../mega-menu/mega-menu-flow';
import { archiveMegaMenu } from '../mega-menu/mega-menu-settings-flow';
import type { MegaMenuChange } from '../mega-menu/mega-menu-inputs';
import type { MegaMenuDependencies } from '../storefront-dependencies';

/** `storefront.archive-mega-menu`: A platform admin archives a mega menu; its versions are kept and its pages follow the default menu. Audited. Key `storefront.mega-menu.publish`. */
export class ArchiveStorefrontMegaMenu extends UseCase<MegaMenuChange, null, MegaMenuFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.archive-mega-menu',
    rule: { kind: 'permissions', allOf: [STOREFRONT_MEGA_MENU_PUBLISH.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MegaMenuDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: MegaMenuChange) {
    return archiveMegaMenu(this.deps, context, input.id, input.body);
  }
}
