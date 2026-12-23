import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SETTINGS_ADMIN_ALERTS_VIEW } from '../../contracts/permissions';
import { ADMIN_ALERTS_CODES } from '../../domain/definitions';
import {
  viewSettingHistory,
  type HistoryInput,
  type SettingHistoryDependencies,
  type SettingHistoryView,
} from '../ai-settings-history';
import type { SettingsFailure } from '../settings-flow';

/**
 * `settings.view-admin-alerts-history` (panel sound phase 1): an admin holding the page's view key reads
 * the latest changes of one of its settings, newest first, at most 50.
 */
export class ViewAdminAlertsHistory extends UseCase<
  HistoryInput,
  readonly SettingHistoryView[],
  SettingsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.view-admin-alerts-history',
    rule: { kind: 'permissions', allOf: [SETTINGS_ADMIN_ALERTS_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SettingHistoryDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: HistoryInput,
  ): Promise<Result<readonly SettingHistoryView[], SettingsFailure>> {
    return viewSettingHistory(this.deps, context, ADMIN_ALERTS_CODES, input ?? {});
  }
}
