import type { Clock, Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { StoreHours, StoreHoursLimits } from '../../domain/store-hours';
import type { SpecialDay, StoreSchedule, WeeklyPeriod } from '../../domain/store-schedule';
import type { DraftAccessDenied, SellersUnavailable } from '../draft/draft-support';
import type { BusinessFileRevisionRepository } from '../ports/business-file-revision.repository';
import type { MarketHours, MarketHoursSource } from '../ports/market-hours';
import type { StoredStoreHours, StoreHoursRepository } from '../ports/store-hours.repository';
import type { StoreHoursLimitsPolicy } from '../ports/store-hours-limits-policy';

// What the use cases of a store's opening hours share (ADR-0064; seller panel upgrade PR 1.1).

export interface StoreHoursView {
  /** The version a save must name; 0: the store never saved its hours. */
  readonly version: number;
  /** The store's own IANA zone: every date and minute here is in it. */
  readonly zone: string;
  /** Null: the store follows {@link marketWeek}. */
  readonly week: readonly WeeklyPeriod[] | null;
  readonly marketWeek: readonly WeeklyPeriod[];
  /** From today on, by date. */
  readonly specialDays: readonly SpecialDay[];
  readonly limits: StoreHoursLimits;
}

export type StoreHoursFailure = DraftAccessDenied | SellersUnavailable;

export interface StoreHoursReadDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly storeHours: StoreHoursRepository;
  readonly storeHoursLimits: StoreHoursLimitsPolicy;
  readonly marketHours: MarketHoursSource;
  readonly revisions: BusinessFileRevisionRepository;
  readonly clock: Clock;
}

export const localDateAt = (at: Temporal.Instant, zone: string): Temporal.PlainDate =>
  at.toZonedDateTimeISO(zone).toPlainDate();

/** The approved zone of one seller; null when it has none, so its hours have no meaning yet. */
export async function approvedZoneOf(
  revisions: BusinessFileRevisionRepository,
  market: MarketContext,
  sellerId: Id<'Seller'>,
): Promise<string | null> {
  const zones = await revisions.approvedZones(market, [sellerId]);
  return zones.get(sellerId)?.operatingTimezone ?? null;
}

export const storeHoursView = (
  hours: StoreHours,
  version: number,
  rest: { readonly zone: string; readonly market: MarketHours; readonly limits: StoreHoursLimits },
): StoreHoursView => ({
  version,
  zone: rest.zone,
  week: hours.week,
  marketWeek: rest.market.week,
  specialDays: hours.specialDays,
  limits: rest.limits,
});

/** The store's hours as the schedule every reader walks. */
export const scheduleOf = (
  stored: StoreHours & Pick<StoredStoreHours, 'version'>,
  zone: string,
  marketWeek: readonly WeeklyPeriod[],
): StoreSchedule => ({
  zone,
  weekOf: stored.week === null ? 'market' : 'store',
  week: stored.week ?? marketWeek,
  specialDays: stored.specialDays,
  // The store status part of ADR-0064 (seller panel upgrade PR 1.1b) fills these two.
  closedDays: null,
  shortStatus: null,
  version: stored.version,
});
