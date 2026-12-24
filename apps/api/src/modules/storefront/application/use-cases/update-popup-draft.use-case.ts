import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_POPUP_EDIT } from '../../contracts/permissions';
import { updatePopupDraft } from '../popup-flow';
import type { PopupDetailView, PopupFailure } from '../popup-flow';
import { withOffers } from '../popup-offer-flow';
import type { StorefrontDependencies } from '../storefront-dependencies';

/** `storefront.update-popup-draft`: An editor replaces the popup draft; every save is a new version. */
export class UpdateStorefrontPopupDraft extends UseCase<
  { readonly popup: unknown; readonly body: unknown },
  PopupDetailView,
  PopupFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.update-popup-draft',
    rule: { kind: 'permissions', allOf: [STOREFRONT_POPUP_EDIT.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: StorefrontDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: { readonly popup: unknown; readonly body: unknown },
  ) {
    return withOffers(this.deps, context, updatePopupDraft(this.deps, context, input));
  }
}
