import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SETTINGS_TAX_VIEW } from '../../contracts/permissions';
import type { SettingsFailure } from '../settings-flow';
import {
  viewTaxSettings,
  type TaxSettingsDependencies,
  type TaxSettingsView,
} from '../tax-settings';

export type { TaxSettingsView };

/**
 * `settings.view-tax-settings`: the Tax settings page of the Market, with the open proposals of the tax
 * controls and what stops the reader from approving each.
 */
export class ViewTaxSettings extends UseCase<
  Record<string, never>,
  TaxSettingsView,
  SettingsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.view-tax-settings',
    rule: { kind: 'permissions', allOf: [SETTINGS_TAX_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: TaxSettingsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext): Promise<Result<TaxSettingsView, SettingsFailure>> {
    return viewTaxSettings(this.deps, context);
  }
}
