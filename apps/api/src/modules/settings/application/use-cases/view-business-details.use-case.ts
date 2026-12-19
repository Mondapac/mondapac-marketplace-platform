import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SETTINGS_BUSINESS_DETAILS_VIEW } from '../../contracts/permissions';
import { BUSINESS_CODES } from '../../domain/definitions';
import type { SettingsDependencies } from '../settings-dependencies';
import { viewSettings, type SettingsFailure, type SettingView } from '../settings-flow';

/**
 * `settings.view-business-details`: an admin reads the company's business details (legal name,
 * trading name, ABN, address) with their versions (Settings › General › Business details; footer
 * management phase 4).
 */
export class ViewBusinessDetails extends UseCase<
  Record<string, never>,
  readonly SettingView[],
  SettingsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.view-business-details',
    rule: { kind: 'permissions', allOf: [SETTINGS_BUSINESS_DETAILS_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SettingsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return viewSettings(this.deps, context, BUSINESS_CODES);
  }
}
