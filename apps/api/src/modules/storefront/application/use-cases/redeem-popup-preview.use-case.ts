import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  redeemPopupPreview,
  type PopupPreviewDependencies,
  type PopupPreviewRead,
} from '../popup-preview-flow';

/**
 * `storefront.redeem-popup-preview`: the buyer site's server spends a popup preview link and reads
 * the popup it was made for, in the public shape (rule `anonymous`: the token is the only
 * credential, and it is spent by this first read).
 */
export class RedeemStorefrontPopupPreview extends UseCase<
  { readonly token?: unknown },
  PopupPreviewRead,
  { readonly code: 'storefront.preview-invalid' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.redeem-popup-preview',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PopupPreviewDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: { readonly token?: unknown }) {
    return redeemPopupPreview(this.deps, context, input);
  }
}

export type { PopupPreviewRead };
