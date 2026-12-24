import type { StoreHours } from '../../domain/store-hours';
import type { OpenPeriod, SpecialDay } from '../../domain/store-schedule';

// The audit row of a save of a store's hours: `StoreHoursChanged` explains the numbers.

const periodCode = ({ startMinute, lengthMinutes }: OpenPeriod): number =>
  startMinute * 10_000 + lengthMinutes;
const dateCode = ({ date }: SpecialDay): number => date.year * 10_000 + date.month * 100 + date.day;

const sideOf = ({ week, specialDays }: StoreHours) => ({
  followsMarket: week === null,
  week: (week ?? []).map((period) => period.startDay * 100_000_000 + periodCode(period)),
  closedDates: specialDays.filter((day) => day.periods.length === 0).map(dateCode),
  specialPeriods: specialDays.flatMap((day) =>
    day.periods.map((period) => dateCode(day) * 100_000_000 + periodCode(period)),
  ),
});

const labelsOf = ({ specialDays }: StoreHours): string =>
  JSON.stringify(
    specialDays.flatMap(({ date, label }) => (label === null ? [] : [date.toString(), label])),
  );

/** Both sides from the same first date on, so that a day that has passed is no change. */
export const storeHoursAuditOf = (before: StoreHours, after: StoreHours) => ({
  before: sideOf(before),
  after: { ...sideOf(after), labelsChanged: labelsOf(before) !== labelsOf(after) },
});
