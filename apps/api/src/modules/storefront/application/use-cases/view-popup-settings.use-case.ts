import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_POPUP_READ } from '../../contracts/permissions';
import {
  viewPopupSettings,
  type PopupSettingsFailure,
  type PopupSettingsView,
} from '../popup-settings/popup-settings-flow';
import type { PopupSettingsDependencies } from '../storefront-dependencies';

export type { PopupSettingsFailure, PopupSettingsView };

/** `storefront.view-popup-settings`: the popup settings of the Market. Key `storefront.popup.read`. */
export class ViewStorefrontPopupSettings extends UseCase<
  void,
  PopupSettingsView,
  PopupSettingsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.view-popup-settings',
    rule: { kind: 'permissions', allOf: [STOREFRONT_POPUP_READ.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PopupSettingsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return viewPopupSettings(this.deps, context);
  }
}
