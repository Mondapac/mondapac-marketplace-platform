import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  viewPublishedPopup,
  type PublicPopupFailure,
  type PublishedPopupAnswer,
} from '../public-popup-flow';
import type { PublishedPopupDependencies } from '../storefront-dependencies';

export type { PublicPopupFailure, PublishedPopupAnswer };

/**
 * `storefront.view-published-popup`: A buyer with no session reads up to three ranked popups for one
 * page, device and delivery area: only approved popups inside their window whose targeting meets the
 * page. The browser shows the first one its own memory allows.
 */
export class ViewPublishedStorefrontPopup extends UseCase<
  unknown,
  PublishedPopupAnswer,
  PublicPopupFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.view-published-popup',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PublishedPopupDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: unknown) {
    return viewPublishedPopup(this.deps, context, input);
  }
}
