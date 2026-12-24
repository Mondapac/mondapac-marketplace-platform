import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_POPUP_APPROVE } from '../../contracts/permissions';
import { resumePopup } from '../popup-approval-flow';
import type { PopupDetailView, PopupFailure } from '../popup-flow';
import { withOffers } from '../popup-offer-flow';
import type { StorefrontDependencies } from '../storefront-dependencies';

/** `storefront.resume-popup`: A platform admin resumes a paused popup (protected key). */
export class ResumeStorefrontPopup extends UseCase<
  { readonly popup: unknown },
  PopupDetailView,
  PopupFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.resume-popup',
    rule: { kind: 'permissions', allOf: [STOREFRONT_POPUP_APPROVE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: StorefrontDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: { readonly popup: unknown }) {
    return withOffers(this.deps, context, resumePopup(this.deps, context, input));
  }
}
