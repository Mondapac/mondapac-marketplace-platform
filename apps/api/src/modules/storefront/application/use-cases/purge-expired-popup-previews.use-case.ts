import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { purgeExpiredPopupPreviews, type PopupPreviewDependencies } from '../popup-preview-flow';

/**
 * `storefront.purge-expired-popup-previews`: for one Market, deletes the popup preview links past
 * their 10 minutes, with any unsaved content they still hold. Rule `system`: run by the hourly job
 * only.
 */
export class PurgeExpiredStorefrontPopupPreviews extends UseCase<
  Record<string, never>,
  { readonly popupPreviews: number },
  never
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.purge-expired-popup-previews',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: Pick<PopupPreviewDependencies, 'unitOfWork' | 'previews' | 'clock'>,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return purgeExpiredPopupPreviews(this.deps, context);
  }
}
