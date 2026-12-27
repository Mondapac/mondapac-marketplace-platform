import type { Logger } from '@nestjs/common';
import type { HostedMarketContexts } from '../../../platform/languages/hosted-market-contexts';
import type { LiveBusinessRegisterSwitch } from '../../../platform/market-config/business-register-switch';
import { SELLER_REGISTER_LOOKUP_CODE } from '../domain/definitions';
import { FollowedSwitch } from './followed-switch';
import type { SettingsDependencies } from './settings-dependencies';

/** Keeps {@link LiveBusinessRegisterSwitch} at what the admins stored. */
export class FollowedBusinessRegisterSwitch extends FollowedSwitch {
  constructor(
    deps: Pick<SettingsDependencies, 'unitOfWork' | 'settings'>,
    live: LiveBusinessRegisterSwitch,
    hosted: Pick<HostedMarketContexts, 'all'>,
    logger: Pick<Logger, 'warn'>,
    refreshMs?: number,
  ) {
    super(
      {
        code: SELLER_REGISTER_LOOKUP_CODE,
        keptMessage: 'settings.register-switch-kept',
        atStart: (marketId) => live.atStart(marketId) === true,
        publish: (marketId, on) => live.publish(marketId, on),
      },
      deps,
      hosted,
      logger,
      refreshMs,
    );
  }
}
