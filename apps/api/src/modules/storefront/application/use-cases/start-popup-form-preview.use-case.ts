import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_POPUP_EDIT } from '../../contracts/permissions';
import {
  startPopupFormPreview,
  type PopupPreviewDependencies,
  type StartedPopupPreview,
  type StartPopupPreviewFailure,
} from '../popup-preview-flow';

interface Input {
  readonly draft?: unknown;
  readonly popupId?: unknown;
  readonly page?: unknown;
  readonly language?: unknown;
}

/**
 * `storefront.start-popup-form-preview`: an admin who may edit popups makes a one-time, 10-minute
 * link that shows the form as it stands, unsaved, on the buyer site (popup upgrade PR 2.3). The
 * body passes the checks of a save and nothing becomes a version; the content is kept only until
 * the link is spent or expires. Audited without the text or the token.
 */
export class StartStorefrontPopupFormPreview extends UseCase<
  Input,
  StartedPopupPreview,
  StartPopupPreviewFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.start-popup-form-preview',
    rule: { kind: 'permissions', allOf: [STOREFRONT_POPUP_EDIT.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PopupPreviewDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input) {
    return startPopupFormPreview(this.deps, context, input);
  }
}
