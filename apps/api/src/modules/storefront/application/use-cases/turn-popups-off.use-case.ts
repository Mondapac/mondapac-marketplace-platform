import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_POPUP_PAUSE } from '../../contracts/permissions';
import {
  turnPopupsOff,
  type PopupSettingsFailure,
  type PopupSettingsView,
} from '../popup-settings/popup-settings-flow';
import type { PopupSettingsDependencies } from '../storefront-dependencies';

/** `storefront.turn-popups-off`: no popup shows on the buyer site. Key `storefront.popup.pause`, as pausing one popup. Audited. */
export class TurnStorefrontPopupsOff extends UseCase<
  void,
  PopupSettingsView,
  PopupSettingsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.turn-popups-off',
    rule: { kind: 'permissions', allOf: [STOREFRONT_POPUP_PAUSE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PopupSettingsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return turnPopupsOff(this.deps, context);
  }
}
