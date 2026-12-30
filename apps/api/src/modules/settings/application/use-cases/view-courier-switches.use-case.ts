import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { LiveCourierSwitches } from '../../../../platform/market-config/courier-switches';
import { SETTINGS_CONNECTIONS_VIEW } from '../../contracts/permissions';
import { courierSwitchCodesOf, courierSwitchDefaultOf } from '../courier-switches';
import type { SettingsDependencies } from '../settings-dependencies';
import { viewSettings, type SettingsFailure, type SettingView } from '../settings-flow';

/** `settings.view-courier-switches`: an admin reads which couriers take new orders in the Market. */
export class ViewCourierSwitches extends UseCase<
  Record<string, never>,
  readonly SettingView[],
  SettingsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.view-courier-switches',
    rule: { kind: 'permissions', allOf: [SETTINGS_CONNECTIONS_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SettingsDependencies,
    private readonly live: LiveCourierSwitches,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<readonly SettingView[], SettingsFailure>> {
    return await viewSettings(
      this.deps,
      context,
      courierSwitchCodesOf(this.live, context),
      courierSwitchDefaultOf(this.live, context),
    );
  }
}
