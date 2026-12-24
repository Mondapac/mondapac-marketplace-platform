import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_POPUP_APPROVE } from '../../contracts/permissions';
import {
  turnPopupsOn,
  type PopupSettingsFailure,
  type PopupSettingsView,
} from '../popup-settings/popup-settings-flow';
import type { PopupSettingsDependencies } from '../storefront-dependencies';

/** `storefront.turn-popups-on`: buyers see popups again. Key `storefront.popup.approve`, as resuming one popup. Audited. */
export class TurnStorefrontPopupsOn extends UseCase<
  unknown,
  PopupSettingsView,
  PopupSettingsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.turn-popups-on',
    rule: { kind: 'permissions', allOf: [STOREFRONT_POPUP_APPROVE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PopupSettingsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: unknown) {
    return turnPopupsOn(this.deps, context, input);
  }
}
