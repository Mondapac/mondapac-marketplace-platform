import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SETTINGS_ADMIN_ALERTS_MANAGE } from '../../contracts/permissions';
import { ADMIN_ALERTS_CODES } from '../../domain/definitions';
import type { SettingsDependencies } from '../settings-dependencies';
import { changeSettings, type SettingChangeView, type SettingsFailure } from '../settings-flow';

interface Input {
  /** `[{ code, value, expectedVersion }]`, each code of the page at most once. */
  readonly changes?: unknown;
  /** The note for the reviewer (System requests); needed only where the area is reviewed. */
  readonly note?: unknown;
}

/**
 * `settings.change-admin-alerts-settings` (panel sound phase 1): an admin holding the protected key saves
 * the Admin alerts page (which notices are urgent and how often they ring), all or
 * nothing. Refused in acting-as, audited per setting and reviewed where the Market reviews the area.
 */
export class ChangeAdminAlertsSettings extends UseCase<
  Input,
  readonly SettingChangeView[],
  SettingsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.change-admin-alerts-settings',
    rule: { kind: 'permissions', allOf: [SETTINGS_ADMIN_ALERTS_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SettingsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: Input,
  ): Promise<Result<readonly SettingChangeView[], SettingsFailure>> {
    return changeSettings(this.deps, context, ADMIN_ALERTS_CODES, input ?? {});
  }
}
