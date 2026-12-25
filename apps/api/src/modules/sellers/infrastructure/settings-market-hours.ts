import type { CallContext } from '@mondapac/shared-kernel';
import type { SettingsFacade } from '../../settings';
import type { MarketHours, MarketHoursSource } from '../application/ports/market-hours';
import { weekOfBusinessHours } from '../domain/store-schedule';

/** {@link MarketHoursSource} on the settings facade's Order acceptance settings. */
export class SettingsMarketHours implements MarketHoursSource {
  constructor(private readonly settings: SettingsFacade) {}

  async read(context: CallContext): Promise<MarketHours | null> {
    const acceptance = await this.settings.orderAcceptance(context);
    if (acceptance === null) return null;
    const week = weekOfBusinessHours(acceptance.businessHours);
    if (week === null) return null;
    return {
      enabled: acceptance.storeHoursEnabled,
      week,
      acceptanceMinutes: acceptance.businessMinutes,
    };
  }
}
