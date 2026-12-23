import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_POPUP_EDIT } from '../../contracts/permissions';
import { createPopup } from '../popup-flow';
import type { PopupDetailView, PopupFailure } from '../popup-flow';
import { withOffers } from '../popup-offer-flow';
import type { StorefrontDependencies } from '../storefront-dependencies';

/** `storefront.create-popup`: An editor creates a popup (a draft) in the Market. */
export class CreateStorefrontPopup extends UseCase<unknown, PopupDetailView, PopupFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.create-popup',
    rule: { kind: 'permissions', allOf: [STOREFRONT_POPUP_EDIT.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: StorefrontDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: unknown) {
    return withOffers(this.deps, context, createPopup(this.deps, context, input));
  }
}
