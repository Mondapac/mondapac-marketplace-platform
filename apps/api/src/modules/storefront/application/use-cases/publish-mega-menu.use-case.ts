import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_MEGA_MENU_PUBLISH } from '../../contracts/permissions';
import {
  type MegaMenuAdminView,
  type MegaMenuFailure,
  publishMegaMenu,
} from '../mega-menu/mega-menu-flow';
import type { MegaMenuChange } from '../mega-menu/mega-menu-inputs';
import type { MegaMenuDependencies } from '../storefront-dependencies';

/** `storefront.publish-mega-menu`: A platform admin publishes the draft they reviewed; a menu that still lacks something is refused. Audited. Key `storefront.mega-menu.publish`. */
export class PublishStorefrontMegaMenu extends UseCase<
  MegaMenuChange,
  MegaMenuAdminView,
  MegaMenuFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.publish-mega-menu',
    rule: { kind: 'permissions', allOf: [STOREFRONT_MEGA_MENU_PUBLISH.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MegaMenuDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: MegaMenuChange) {
    return publishMegaMenu(this.deps, context, input.id, input.body);
  }
}
