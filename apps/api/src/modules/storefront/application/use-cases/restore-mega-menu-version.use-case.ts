import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_MEGA_MENU_PUBLISH } from '../../contracts/permissions';
import {
  type MegaMenuAdminView,
  type MegaMenuFailure,
  restoreMegaMenuVersion,
} from '../mega-menu/mega-menu-flow';
import type { MegaMenuChange } from '../mega-menu/mega-menu-inputs';
import type { MegaMenuDependencies } from '../storefront-dependencies';

/** `storefront.restore-mega-menu-version`: A platform admin copies an earlier published version into the draft. Audited. Key `storefront.mega-menu.publish`. */
export class RestoreStorefrontMegaMenuVersion extends UseCase<
  MegaMenuChange,
  MegaMenuAdminView,
  MegaMenuFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.restore-mega-menu-version',
    rule: { kind: 'permissions', allOf: [STOREFRONT_MEGA_MENU_PUBLISH.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MegaMenuDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: MegaMenuChange) {
    return restoreMegaMenuVersion(this.deps, context, input.id, input.body);
  }
}
