import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_APPEARANCE_VIEW } from '../../contracts/permissions';
import {
  viewAdminLook,
  type AppearanceLookFailure,
  type AppearanceLookView,
} from '../appearance-look/appearance-look-flow';
import type { AppearanceLookDependencies } from '../storefront-dependencies';

/** `storefront.view-appearance-look`: the look in force with all its palettes, for the admin tab. Key `storefront.appearance.view`. */
export class ViewStorefrontLook extends UseCase<void, AppearanceLookView, AppearanceLookFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.view-appearance-look',
    rule: { kind: 'permissions', allOf: [STOREFRONT_APPEARANCE_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AppearanceLookDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return viewAdminLook(this.deps, context);
  }
}
