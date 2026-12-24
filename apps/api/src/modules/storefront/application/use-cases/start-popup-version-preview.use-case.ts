import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_POPUP_READ } from '../../contracts/permissions';
import {
  startPopupVersionPreview,
  type PopupPreviewDependencies,
  type StartedPopupPreview,
  type StartPopupPreviewFailure,
} from '../popup-preview-flow';

interface Input {
  readonly popupId?: unknown;
  readonly versionId?: unknown;
  readonly page?: unknown;
  readonly language?: unknown;
}

/**
 * `storefront.start-popup-version-preview`: an admin who may read popups makes a one-time,
 * 10-minute link that shows one saved version of a popup on the buyer site (popup upgrade PR 2.3).
 * Audited; the token is never stored or logged.
 */
export class StartStorefrontPopupVersionPreview extends UseCase<
  Input,
  StartedPopupPreview,
  StartPopupPreviewFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.start-popup-version-preview',
    rule: { kind: 'permissions', allOf: [STOREFRONT_POPUP_READ.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PopupPreviewDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input) {
    return startPopupVersionPreview(this.deps, context, input);
  }
}

export type { StartedPopupPreview };
