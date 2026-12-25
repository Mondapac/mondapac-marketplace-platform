import { err, Temporal, type Clock, type Id, type MarketContext } from '@mondapac/shared-kernel';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { StoreHours, StoreHoursLimits } from '../../domain/store-hours';
import type { SpecialDay, StoreSchedule, WeeklyPeriod } from '../../domain/store-schedule';
import type { DraftAccessDenied, SellersUnavailable } from '../draft/draft-support';
import type { DraftingFailure, DraftingStanding } from '../drafting/drafting-eligibility';
import type { BusinessFileRevisionRepository } from '../ports/business-file-revision.repository';
import type { MarketHours, MarketHoursSource } from '../ports/market-hours';
import {
  NO_STORE_HOURS,
  type StoredStoreHours,
  type StoreHoursRepository,
} from '../ports/store-hours.repository';
import type {
  SpecialDayCalendar,
  StoreHoursLimitsPolicy,
} from '../ports/store-hours-limits-policy';

// What the use cases of a store's opening hours share (ADR-0064; seller panel upgrade PR 1.1).

export interface StoreHoursView {
  /** The Market's switch (R18): off, the panel does not show the page. */
  readonly enabled: boolean;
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
  readonly calendar: SpecialDayCalendar;
}

export type StoreHoursFailure = DraftAccessDenied | SellersUnavailable;

/** The page and its save are also open to a waiting seller (ADR-0071 decision 2). */
export type StoreHoursDraftingFailure = StoreHoursFailure | DraftingFailure;

/**
 * The Market's switch (R18) is off, so no page shows store hours. Hours or a status saved now would
 * be forgotten, and stop orders on the day the switch goes on. Only ending a status stays allowed.
 */
export interface StoreHoursSwitchedOff {
  readonly code: 'store-hours.switched-off';
}
export const switchedOff = err<StoreHoursSwitchedOff>({ code: 'store-hours.switched-off' });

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

/**
 * The zone the seller sets its own hours in: the approved one, or for a waiting seller
 * (`drafting`, ADR-0071 decision 2) the zone of the file it sent last. Every reader outside the
 * seller's own page keeps to {@link approvedZoneOf}, so a waiting seller's hours reach nobody.
 */
export async function ownZoneOf(
  revisions: BusinessFileRevisionRepository,
  market: MarketContext,
  sellerId: Id<'Seller'>,
  standing: DraftingStanding,
): Promise<string | null> {
  const approved = await approvedZoneOf(revisions, market, sellerId);
  if (approved !== null || standing === 'approved') return approved;
  return (await revisions.findLatest(market, sellerId))?.operatingTimezone ?? null;
}

/** One store's hours as stored. Damaged ones throw: the page fails and never shows a guess. */
export async function storedHoursOf(
  storeHours: StoreHoursRepository,
  market: MarketContext,
  sellerId: Id<'Seller'>,
  from: Temporal.PlainDate,
): Promise<StoredStoreHours> {
  const stored = (await storeHours.findMany(market, [sellerId], from)).get(sellerId);
  if (stored === 'unreadable') throw new Error('the stored hours of the store do not agree');
  return stored ?? NO_STORE_HOURS;
}

export const storeHoursView = (
  hours: StoreHours,
  version: number,
  rest: {
    readonly zone: string;
    readonly market: MarketHours;
    readonly limits: StoreHoursLimits;
    readonly calendar: SpecialDayCalendar;
  },
): StoreHoursView => ({
  enabled: rest.market.enabled,
  version,
  zone: rest.zone,
  week: hours.week,
  marketWeek: rest.market.week,
  specialDays: hours.specialDays,
  limits: rest.limits,
  calendar: rest.calendar,
});

/** The Market's calendar for a store, as far ahead as it may set a special day. */
export const calendarOf = (
  policy: StoreHoursLimitsPolicy,
  market: MarketContext,
  zone: string,
  today: Temporal.PlainDate,
  limits: StoreHoursLimits,
): SpecialDayCalendar =>
  policy.calendar(market, zone, today, today.add({ days: limits.daysAheadMax }));

/**
 * The store's hours and status as the schedule every reader walks. A status that has passed is left
 * out; a closing that ended yesterday stays, because it also took yesterday's evening away.
 */
export function scheduleOf(
  stored: Omit<StoredStoreHours, 'hoursVersion'>,
  zone: string,
  marketWeek: readonly WeeklyPeriod[],
  now: Temporal.Instant,
): StoreSchedule {
  const yesterday = localDateAt(now, zone).subtract({ days: 1 });
  const { shortStatus: short, closedDays: closed } = stored;
  return {
    zone,
    weekOf: stored.week === null ? 'market' : 'store',
    week: stored.week ?? marketWeek,
    specialDays: stored.specialDays,
    // Field by field: the row's id and the pause reason are not for other modules (decision 8).
    closedDays:
      closed === null || Temporal.PlainDate.compare(closed.lastDate, yesterday) < 0
        ? null
        : {
            firstDate: closed.firstDate,
            lastDate: closed.lastDate,
            startsAt: closed.startsAt,
            message: closed.message,
          },
    shortStatus:
      short === null || Temporal.Instant.compare(short.until, now) <= 0
        ? null
        : {
            startsAt: short.startsAt,
            until: short.until,
            ...(short.kind === 'busy'
              ? { kind: short.kind, extraMinutes: short.extraMinutes }
              : { kind: short.kind }),
          },
    version: stored.version,
  };
}
