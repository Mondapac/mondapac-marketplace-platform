import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_POPUP_APPROVE } from '../../contracts/permissions';
import { approvePopup } from '../popup-approval-flow';
import type { PopupDetailView, PopupFailure } from '../popup-flow';
import { withOffers } from '../popup-offer-flow';
import type { StorefrontDependencies } from '../storefront-dependencies';

/** `storefront.approve-popup`: A second platform admin approves a submitted draft (protected key; never the admin who saved or sent it). */
export class ApproveStorefrontPopup extends UseCase<
  { readonly popup: unknown; readonly body: unknown },
  PopupDetailView,
  PopupFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.approve-popup',
    rule: { kind: 'permissions', allOf: [STOREFRONT_POPUP_APPROVE.key] },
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
    return withOffers(this.deps, context, approvePopup(this.deps, context, input));
  }
}
