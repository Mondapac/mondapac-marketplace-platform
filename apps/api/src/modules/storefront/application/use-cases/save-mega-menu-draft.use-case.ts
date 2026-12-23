import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_MEGA_MENU_EDIT } from '../../contracts/permissions';
import {
  type MegaMenuAdminView,
  type MegaMenuFailure,
  saveMegaMenuDraft,
} from '../mega-menu/mega-menu-flow';
import type { MegaMenuChange } from '../mega-menu/mega-menu-inputs';
import type { MegaMenuDependencies } from '../storefront-dependencies';

/** `storefront.save-mega-menu-draft`: An editor saves the whole menu document as the draft; buyers see nothing until it is published. A stale `expectedVersion` is a conflict. Audited. Key `storefront.mega-menu.edit`. */
export class SaveStorefrontMegaMenuDraft extends UseCase<
  MegaMenuChange,
  MegaMenuAdminView,
  MegaMenuFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.save-mega-menu-draft',
    rule: { kind: 'permissions', allOf: [STOREFRONT_MEGA_MENU_EDIT.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MegaMenuDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: MegaMenuChange) {
    return saveMegaMenuDraft(this.deps, context, input.id, input.body);
  }
}
