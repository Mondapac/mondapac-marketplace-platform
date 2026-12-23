import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SETTINGS_ADMIN_ALERTS_VIEW } from '../../contracts/permissions';
import { ADMIN_ALERTS_CODES } from '../../domain/definitions';
import type { SettingsDependencies } from '../settings-dependencies';
import { viewSettings, type SettingsFailure, type SettingView } from '../settings-flow';

/** `settings.view-admin-alerts-settings` (panel sound phase 1): an admin reads the Admin alerts page (which notices are urgent and how often they ring). */
export class ViewAdminAlertsSettings extends UseCase<
  Record<string, never>,
  readonly SettingView[],
  SettingsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.view-admin-alerts-settings',
    rule: { kind: 'permissions', allOf: [SETTINGS_ADMIN_ALERTS_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SettingsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return viewSettings(this.deps, context, ADMIN_ALERTS_CODES);
  }
}
