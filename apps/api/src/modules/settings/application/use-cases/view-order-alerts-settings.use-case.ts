import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SETTINGS_ORDER_ALERTS_VIEW } from '../../contracts/permissions';
import { ORDER_ALERTS_CODES } from '../../domain/definitions';
import type { SettingsDependencies } from '../settings-dependencies';
import { viewSettings, type SettingsFailure, type SettingView } from '../settings-flow';

/** `settings.view-order-alerts-settings` (panel sound phase 1): an admin reads the Order alerts page (how the seller panel rings for a waiting order). */
export class ViewOrderAlertsSettings extends UseCase<
  Record<string, never>,
  readonly SettingView[],
  SettingsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.view-order-alerts-settings',
    rule: { kind: 'permissions', allOf: [SETTINGS_ORDER_ALERTS_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SettingsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return viewSettings(this.deps, context, ORDER_ALERTS_CODES);
  }
}
