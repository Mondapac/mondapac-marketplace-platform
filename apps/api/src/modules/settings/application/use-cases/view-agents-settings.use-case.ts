import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SETTINGS_AGENTS_VIEW } from '../../contracts/permissions';
import { AGENTS_CODES } from '../../domain/definitions';
import type { SettingsDependencies } from '../settings-dependencies';
import { viewSettings, type SettingsFailure, type SettingView } from '../settings-flow';

/**
 * `settings.view-agents-settings` (ADR-0045 decision 9, agents phase 2 B1): an admin reads the
 * Market's Agents settings (the module and payout switches, the rates, the join code lifetimes,
 * the referral backdate, the statement and payout days and the conversation limit) with their
 * versions.
 */
export class ViewAgentsSettings extends UseCase<
  Record<string, never>,
  readonly SettingView[],
  SettingsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.view-agents-settings',
    rule: { kind: 'permissions', allOf: [SETTINGS_AGENTS_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SettingsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return viewSettings(this.deps, context, AGENTS_CODES);
  }
}
