import type { Logger } from '@nestjs/common';
import type { MarketContext, MarketId } from '@mondapac/shared-kernel';
import type { HostedMarketContexts } from '../../../platform/languages/hosted-market-contexts';
import { FollowedSettings, type StoredValue } from './followed-settings';
import type { SettingsDependencies } from './settings-dependencies';

/** An on/off setting that another part of the platform reads from this server's memory. */
export interface FollowedSwitchTarget {
  readonly code: string;
  /** What the log says when a read failed. */
  readonly keptMessage: string;
  /** The value while no admin ever set it. */
  readonly atStart: (marketId: MarketId) => boolean;
  readonly publish: (marketId: MarketId, on: boolean) => void;
}

/** {@link FollowedSettings} of one on/off setting; a stored value the definition does not allow is off. */
export class FollowedSwitch extends FollowedSettings {
  protected readonly codes: readonly string[];
  protected readonly keptMessage: string;

  constructor(
    private readonly target: FollowedSwitchTarget,
    deps: Pick<SettingsDependencies, 'unitOfWork' | 'settings'>,
    hosted: Pick<HostedMarketContexts, 'all'>,
    logger: Pick<Logger, 'warn'>,
    refreshMs?: number,
  ) {
    super(deps, hosted, logger, refreshMs);
    this.codes = [target.code];
    this.keptMessage = target.keptMessage;
  }

  protected publish({ marketId }: MarketContext, stored: (code: string) => StoredValue): void {
    const { code, atStart, publish } = this.target;
    const value = stored(code);
    publish(marketId, value === undefined ? atStart(marketId) : value === 'on');
  }
}
