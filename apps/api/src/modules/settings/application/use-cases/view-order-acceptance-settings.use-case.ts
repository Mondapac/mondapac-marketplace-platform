import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SETTINGS_ORDER_ACCEPTANCE_VIEW } from '../../contracts/permissions';
import { ORDER_ACCEPTANCE_CODES } from '../../domain/definitions';
import type { SettingsDependencies } from '../settings-dependencies';
import {
  viewSettings,
  type DefaultOf,
  type SettingsFailure,
  type SettingView,
} from '../settings-flow';

/**
 * `settings.view-order-acceptance-settings`: an admin reads the Market's Order acceptance settings
 * (manual or automatic, the two acceptance times, the business days and hours, the ready grace, the
 * reminder lead time) with their versions (seller accept flow, phase 2), and the switch and limits
 * of the stores' own hours (ADR-0064), a limit without a row at its Market config value.
 */
export class ViewOrderAcceptanceSettings extends UseCase<
  Record<string, never>,
  readonly SettingView[],
  SettingsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.view-order-acceptance-settings',
    rule: { kind: 'permissions', allOf: [SETTINGS_ORDER_ACCEPTANCE_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SettingsDependencies,
    private readonly defaultOf: (context: CallContext) => DefaultOf,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return viewSettings(this.deps, context, ORDER_ACCEPTANCE_CODES, this.defaultOf(context));
  }
}
