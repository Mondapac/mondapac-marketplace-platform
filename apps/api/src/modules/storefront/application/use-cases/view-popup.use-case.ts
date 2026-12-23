import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_POPUP_READ } from '../../contracts/permissions';
import { viewPopup } from '../popup-flow';
import type { PopupDetailView, PopupFailure, PopupVersionView } from '../popup-flow';
import { withOffers } from '../popup-offer-flow';
import type { StorefrontDependencies } from '../storefront-dependencies';

export type { PopupDetailView, PopupVersionView };

/** `storefront.view-popup`: An admin reads a popup with its draft, live version and versions. */
export class ViewStorefrontPopup extends UseCase<
  { readonly popup: unknown },
  PopupDetailView,
  PopupFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.view-popup',
    rule: { kind: 'permissions', allOf: [STOREFRONT_POPUP_READ.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: StorefrontDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: { readonly popup: unknown }) {
    return withOffers(this.deps, context, viewPopup(this.deps, context, input));
  }
}
