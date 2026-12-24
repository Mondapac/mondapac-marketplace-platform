import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_POPUP_EDIT } from '../../contracts/permissions';
import { restorePopupVersion } from '../popup-copy-flow';
import type { PopupDetailView, PopupFailure } from '../popup-flow';
import { withOffers } from '../popup-offer-flow';
import type { StorefrontDependencies } from '../storefront-dependencies';

/** `storefront.restore-popup-version`: An editor copies an earlier version into the draft, as a new version. */
export class RestoreStorefrontPopupVersion extends UseCase<
  { readonly popup: unknown; readonly body: unknown },
  PopupDetailView,
  PopupFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.restore-popup-version',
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
    return withOffers(this.deps, context, restorePopupVersion(this.deps, context, input));
  }
}
