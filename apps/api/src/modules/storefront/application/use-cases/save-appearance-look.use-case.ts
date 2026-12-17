import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_APPEARANCE_MANAGE } from '../../contracts/permissions';
import {
  saveLook,
  type AppearanceLookFailure,
  type AppearanceLookView,
} from '../appearance-look/appearance-look-flow';
import type { AppearanceLookDependencies } from '../storefront-dependencies';

/** `storefront.save-appearance-look`: an admin saves the whole look (palettes, default, buyer choice, corners, text size, fonts); buyers see it at once. Key `storefront.appearance.manage`. Insert-only versions: a stale `expectedVersion` is a conflict. Audited. */
export class SaveStorefrontLook extends UseCase<
  unknown,
  AppearanceLookView,
  AppearanceLookFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.save-appearance-look',
    rule: { kind: 'permissions', allOf: [STOREFRONT_APPEARANCE_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AppearanceLookDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: unknown) {
    return saveLook(this.deps, context, input);
  }
}
