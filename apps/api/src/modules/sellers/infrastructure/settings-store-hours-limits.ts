import { Temporal, type CallContext, type MarketContext } from '@mondapac/shared-kernel';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { SettingsFacade } from '../../settings';
import type {
  SpecialDayCalendar,
  StoreHoursLimitsPolicy,
} from '../application/ports/store-hours-limits-policy';
import type { StoreHoursLimits } from '../domain/store-hours';

/**
 * {@link StoreHoursLimitsPolicy} on the admin's settings of the Market (seller panel upgrade PR
 * 1.7). How far ahead a date may lie has no setting; it and the calendar are Market config.
 */
export class SettingsStoreHoursLimits implements StoreHoursLimitsPolicy {
  constructor(
    private readonly markets: MarketRegistry,
    private readonly settings: Pick<SettingsFacade, 'storeHoursLimits'>,
  ) {}

  async limits(context: CallContext): Promise<StoreHoursLimits | null> {
    const config = this.markets.get(context.market.marketId).sellers?.storeHours;
    const settings = await this.settings.storeHoursLimits(context);
    if (config === undefined || settings === null) return null;
    // Every limit an admin can set, over the ones only the config has.
    return { ...config, ...settings };
  }

  calendar(
    market: MarketContext,
    zone: string,
    from: Temporal.PlainDate,
    to: Temporal.PlainDate,
  ): SpecialDayCalendar {
    const calendar = this.markets.get(market.marketId).sellers?.specialDayCalendar;
    const compare = (a: Temporal.PlainDate, b: Temporal.PlainDate) =>
      Temporal.PlainDate.compare(a, b);
    return {
      holidays: (calendar?.holidays ?? [])
        .filter(({ zones }) => zones.includes(zone))
        .map(({ date, name, note }) => ({
          date: Temporal.PlainDate.from(date),
          name,
          note: note ?? null,
        }))
        .filter(({ date }) => compare(date, from) >= 0 && compare(date, to) <= 0)
        .sort((a, b) => compare(a.date, b.date)),
      occasions: calendar?.occasions ?? [],
    };
  }
}
