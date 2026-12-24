import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_POPUP_APPROVE } from '../../contracts/permissions';
import {
  savePopupRules,
  type PopupSettingsFailure,
  type PopupSettingsView,
} from '../popup-settings/popup-settings-flow';
import type { PopupSettingsDependencies } from '../storefront-dependencies';

/** `storefront.save-popup-settings`: an admin changes the rest after a close and the cart rule. Key `storefront.popup.approve`: it changes how often buyers get every popup, with no second person. Audited. */
export class SaveStorefrontPopupSettings extends UseCase<
  unknown,
  PopupSettingsView,
  PopupSettingsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.save-popup-settings',
    rule: { kind: 'permissions', allOf: [STOREFRONT_POPUP_APPROVE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PopupSettingsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: unknown) {
    return savePopupRules(this.deps, context, input);
  }
}
