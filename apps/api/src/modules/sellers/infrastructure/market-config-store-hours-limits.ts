import { Temporal, type MarketContext } from '@mondapac/shared-kernel';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import type {
  SpecialDayCalendar,
  StoreHoursLimitsPolicy,
} from '../application/ports/store-hours-limits-policy';
import type { StoreHoursLimits } from '../domain/store-hours';

/** {@link StoreHoursLimitsPolicy} on the Market's `sellers.storeHours`. */
export class MarketConfigStoreHoursLimits implements StoreHoursLimitsPolicy {
  constructor(private readonly markets: MarketRegistry) {}

  limits(market: MarketContext): StoreHoursLimits | null {
    return this.markets.get(market.marketId).sellers?.storeHours ?? null;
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
