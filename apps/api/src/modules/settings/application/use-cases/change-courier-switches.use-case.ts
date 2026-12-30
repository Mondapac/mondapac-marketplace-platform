import type { CallContext, MarketContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { LiveCourierSwitches } from '../../../../platform/market-config/courier-switches';
import { SETTINGS_CONNECTIONS_MANAGE } from '../../contracts/permissions';
import { SETTINGS_COURIERS_STEP_UP } from '../../contracts/step-up';
import { courierSwitchCodesOf, courierSwitchDefaultOf } from '../courier-switches';
import type { SettingsDependencies } from '../settings-dependencies';
import { changeSettings, type SettingChangeView, type SettingsFailure } from '../settings-flow';

interface Input {
  readonly changes?: unknown;
  /** The note for the reviewer (System requests); needed only where the area is reviewed. */
  readonly note?: unknown;
}

/**
 * `settings.change-courier-switches`: an admin switches a courier on or off for new orders, from the
 * version they saw. A courier that is on books real, paid deliveries, so it takes the key of the
 * Connections page. Refused in acting-as; every change spends a fresh two-step code in the unit
 * (`settings.couriers.change`), is audited and reviewed where the Market reviews the area.
 */
export class ChangeCourierSwitches extends UseCase<
  Input,
  readonly SettingChangeView[],
  SettingsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.change-courier-switches',
    rule: { kind: 'permissions', allOf: [SETTINGS_CONNECTIONS_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SettingsDependencies,
    private readonly live: LiveCourierSwitches,
    /** After a save: this server uses it at once, the others within their refresh time. */
    private readonly followed: (market: MarketContext) => Promise<void>,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: Input,
  ): Promise<Result<readonly SettingChangeView[], SettingsFailure>> {
    const result = await changeSettings(
      this.deps,
      context,
      courierSwitchCodesOf(this.live, context),
      input ?? {},
      { action: SETTINGS_COURIERS_STEP_UP },
      undefined,
      undefined,
      courierSwitchDefaultOf(this.live, context),
    );
    if (result.ok) await this.followed(context.market);
    return result;
  }
}
