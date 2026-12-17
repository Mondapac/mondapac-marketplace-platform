import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  viewPublicLook,
  type AppearanceLookFailure,
  type AppearanceLookView,
} from '../appearance-look/appearance-look-flow';
import type { AppearanceLookDependencies } from '../storefront-dependencies';

/** `storefront.view-public-appearance-look`: what the buyer site renders as its look, with no session: palettes (not archived), default, buyer choice, shape and fonts; nothing else. */
export class ViewPublicStorefrontLook extends UseCase<
  void,
  AppearanceLookView,
  AppearanceLookFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.view-public-appearance-look',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AppearanceLookDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return viewPublicLook(this.deps, context);
  }
}
