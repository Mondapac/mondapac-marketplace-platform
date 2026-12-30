import type { Logger } from '@nestjs/common';
import type { CallContext, MarketContext } from '@mondapac/shared-kernel';
import type { HostedMarketContexts } from '../../../platform/languages/hosted-market-contexts';
import type { LiveCourierSwitches } from '../../../platform/market-config/courier-switches';
import { COURIER_CODES } from '../../../platform/market-config/courier-switches';
import { COURIER_SWITCH_CODES, courierSwitchCode } from '../domain/definitions';
import { FollowedSettings, type StoredValue } from './followed-settings';
import type { SettingsDependencies } from './settings-dependencies';
import type { DefaultOf } from './settings-flow';

/** Keeps {@link LiveCourierSwitches} at what the admins stored; a value it does not know is off. */
export class FollowedCourierSwitches extends FollowedSettings {
  protected readonly codes = COURIER_SWITCH_CODES;
  protected readonly keptMessage = 'settings.courier-switches-kept';

  constructor(
    deps: Pick<SettingsDependencies, 'unitOfWork' | 'settings'>,
    private readonly live: LiveCourierSwitches,
    hosted: Pick<HostedMarketContexts, 'all'>,
    logger: Pick<Logger, 'warn'>,
  ) {
    super(deps, hosted, logger);
  }

  protected publish({ marketId }: MarketContext, stored: (code: string) => StoredValue): void {
    this.live.publish(
      marketId,
      new Map(
        COURIER_CODES.flatMap((courier) => {
          const value = stored(courierSwitchCode(courier));
          return value === undefined ? [] : [[courier, value === 'on'] as const];
        }),
      ),
    );
  }
}

/** The switches a Market has: one for each courier it has settings of. */
export const courierSwitchCodesOf = (
  live: Pick<LiveCourierSwitches, 'couriersOf'>,
  { market }: CallContext,
): readonly string[] => live.couriersOf(market.marketId).map(courierSwitchCode);

/** The value of a switch while the Market has no row: what its file says. */
export const courierSwitchDefaultOf =
  (live: Pick<LiveCourierSwitches, 'atStart'>, { market }: CallContext): DefaultOf =>
  (code) => {
    const courier = COURIER_CODES.find((one) => courierSwitchCode(one) === code);
    return courier !== undefined && live.atStart(market.marketId, courier) === true ? 'on' : 'off';
  };
