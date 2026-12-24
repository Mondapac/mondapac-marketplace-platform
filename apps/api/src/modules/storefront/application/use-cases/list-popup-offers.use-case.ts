import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_POPUP_EDIT } from '../../contracts/permissions';
import { listPopupOffers } from '../popup-offer-flow';
import type { PopupOfferView } from '../popup-offer-facts';
import type { PopupOfferChoices, PopupOfferFailure } from '../popup-offer-flow';
import type { StorefrontDependencies } from '../storefront-dependencies';

export type { PopupOfferChoices, PopupOfferView };

/**
 * `storefront.list-popup-offers`: the offers a popup may advertise, for the editor's picker. The
 * popup's own edit key: its writer needs no promotions key and sees only what may be advertised.
 */
export class ListStorefrontPopupOffers extends UseCase<
  { readonly query?: unknown },
  PopupOfferChoices,
  PopupOfferFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.list-popup-offers',
    rule: { kind: 'permissions', allOf: [STOREFRONT_POPUP_EDIT.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: StorefrontDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: { readonly query?: unknown }) {
    return listPopupOffers(this.deps, context, input);
  }
}
