import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_POPUP_PAUSE } from '../../contracts/permissions';
import { pausePopup } from '../popup-approval-flow';
import type { PopupDetailView, PopupFailure } from '../popup-flow';
import { withOffers } from '../popup-offer-flow';
import type { StorefrontDependencies } from '../storefront-dependencies';

/** `storefront.pause-popup`: An editor pauses an approved popup at once, with no approval. */
export class PauseStorefrontPopup extends UseCase<
  { readonly popup: unknown },
  PopupDetailView,
  PopupFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.pause-popup',
    rule: { kind: 'permissions', allOf: [STOREFRONT_POPUP_PAUSE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: StorefrontDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: { readonly popup: unknown }) {
    return withOffers(this.deps, context, pausePopup(this.deps, context, input));
  }
}
