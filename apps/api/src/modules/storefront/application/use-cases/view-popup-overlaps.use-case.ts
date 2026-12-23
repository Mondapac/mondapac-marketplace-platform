import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_POPUP_READ } from '../../contracts/permissions';
import type { PopupFailure } from '../popup-flow';
import { viewPopupOverlaps, type PopupOverlaps } from '../popup-overlaps-flow';
import type { StorefrontDependencies } from '../storefront-dependencies';

export type { PopupOverlaps };

/**
 * `storefront.view-popup-overlaps`: the approved popups that a buyer could meet together with this
 * one, in the order buyers are offered them, for the editor's Order card.
 */
export class ViewStorefrontPopupOverlaps extends UseCase<
  { readonly popup: unknown },
  PopupOverlaps,
  PopupFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.view-popup-overlaps',
    rule: { kind: 'permissions', allOf: [STOREFRONT_POPUP_READ.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: StorefrontDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: { readonly popup: unknown }) {
    return viewPopupOverlaps(this.deps, context, input);
  }
}
