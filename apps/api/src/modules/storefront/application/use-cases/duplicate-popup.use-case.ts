import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_POPUP_EDIT } from '../../contracts/permissions';
import { duplicatePopup } from '../popup-copy-flow';
import type { PopupDetailView, PopupFailure } from '../popup-flow';
import { withOffers } from '../popup-offer-flow';
import type { StorefrontDependencies } from '../storefront-dependencies';

/** `storefront.duplicate-popup`: An editor copies a popup as a new draft with a new window. */
export class DuplicateStorefrontPopup extends UseCase<
  { readonly popup: unknown },
  PopupDetailView,
  PopupFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.duplicate-popup',
    rule: { kind: 'permissions', allOf: [STOREFRONT_POPUP_EDIT.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: StorefrontDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: { readonly popup: unknown }) {
    return withOffers(this.deps, context, duplicatePopup(this.deps, context, input));
  }
}
