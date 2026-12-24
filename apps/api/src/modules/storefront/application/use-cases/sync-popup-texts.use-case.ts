import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  syncPopupTexts,
  type PopupTextsFailure,
  type PopupTextsOutcome,
} from '../popup-translation-flow';
import type { StorefrontDependencies } from '../storefront-dependencies';

/** `storefront.sync-popup-texts`: after a popup's words may have changed (a never-approved popup saved or copied, an approval, an archive), they become translatable texts of the languages module (`page.p-<id>.*`): the live version's once approved, else the draft's; none once archived. Re-reads the popup, so a late or repeated delivery converges. Rule `system` (storefront's subscriber). */
export class SyncPopupTexts extends UseCase<
  { readonly popupId: unknown },
  PopupTextsOutcome,
  PopupTextsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.sync-popup-texts',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: StorefrontDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: { readonly popupId: unknown },
  ): Promise<Result<PopupTextsOutcome, PopupTextsFailure>> {
    return syncPopupTexts(this.deps, context, input);
  }
}
