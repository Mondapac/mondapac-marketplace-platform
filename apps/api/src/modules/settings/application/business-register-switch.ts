import type { Logger } from '@nestjs/common';
import type { MarketContext } from '@mondapac/shared-kernel';
import type { HostedMarketContexts } from '../../../platform/languages/hosted-market-contexts';
import type { LiveBusinessRegisterSwitch } from '../../../platform/market-config/business-register-switch';
import { SELLER_REGISTER_LOOKUP_CODE } from '../domain/definitions';
import { FollowedSettings, type StoredValue } from './followed-settings';
import type { SettingsDependencies } from './settings-dependencies';

/** Keeps {@link LiveBusinessRegisterSwitch} at what the admins stored; a value it does not know is off. */
export class FollowedBusinessRegisterSwitch extends FollowedSettings {
  protected readonly codes = [SELLER_REGISTER_LOOKUP_CODE];
  protected readonly keptMessage = 'settings.register-switch-kept';

  constructor(
    deps: Pick<SettingsDependencies, 'unitOfWork' | 'settings'>,
    private readonly live: LiveBusinessRegisterSwitch,
    hosted: Pick<HostedMarketContexts, 'all'>,
    logger: Pick<Logger, 'warn'>,
  ) {
    super(deps, hosted, logger);
  }

  protected publish({ marketId }: MarketContext, stored: (code: string) => StoredValue): void {
    const value = stored(SELLER_REGISTER_LOOKUP_CODE);
    this.live.publish(
      marketId,
      value === undefined ? this.live.atStart(marketId) === true : value === 'on',
    );
  }
}
