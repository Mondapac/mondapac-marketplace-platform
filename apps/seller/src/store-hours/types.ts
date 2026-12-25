// The store's opening hours (apps/api sellers, store-hours.controller.ts; ADR-0064). Every date and
// minute is on the clock of the store's own zone; a period belongs to the day it starts on.

export const STORE_HOURS_HREF = '/settings/store-hours';
export const STORE_HOURS_PATH = 'sellers/store-hours';
export const STORE_HOURS_VIEW_PERMISSION = 'sellers.store-hours.view';
export const STORE_HOURS_MANAGE_PERMISSION = 'sellers.store-hours.manage';

export interface OpenPeriod {
  /** Minutes after midnight, 0 to 1439. */
  readonly startMinute: number;
  /** 1 to 1440: a period may pass midnight. */
  readonly lengthMinutes: number;
}

export interface WeeklyPeriod extends OpenPeriod {
  /** ISO weekday, 1 Monday to 7 Sunday. */
  readonly startDay: number;
}

export interface SpecialDay {
  readonly date: string;
  /** Empty: closed that day. */
  readonly periods: readonly OpenPeriod[];
  readonly label: string | null;
}

export interface CalendarHoliday {
  readonly date: string;
  readonly name: string;
  readonly note: string | null;
}

export interface StoreHoursView {
  /** The Market's switch (R18): off, no page shows store hours. */
  readonly enabled: boolean;
  readonly version: number;
  readonly zone: string;
  /** Null: the store follows `marketWeek`. */
  readonly week: readonly WeeklyPeriod[] | null;
  readonly marketWeek: readonly WeeklyPeriod[];
  readonly specialDays: readonly SpecialDay[];
  readonly limits: {
    readonly periodsPerDayMax: number;
    readonly specialDaysMax: number;
    readonly daysAheadMax: number;
    readonly closedDaysMax: number;
  };
  readonly calendar: {
    readonly holidays: readonly CalendarHoliday[];
    readonly occasions: readonly string[];
  };
}

/** The longest name of a special day the API takes. */
export const LABEL_MAX = 60;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;
const isPeriod = (value: unknown): value is OpenPeriod =>
  isRecord(value) &&
  Number.isInteger(value['startMinute']) &&
  Number.isInteger(value['lengthMinutes']);
const isWeek = (value: unknown): value is readonly WeeklyPeriod[] =>
  Array.isArray(value) &&
  value.every(
    (one: unknown) => isPeriod(one) && Number.isInteger((one as { startDay?: unknown }).startDay),
  );
const isDate = (value: unknown): value is string =>
  typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
const isText = (value: unknown): value is string | null =>
  value === null || typeof value === 'string';

/** The answer checked; null when malformed. */
export function storeHoursOf(value: unknown): StoreHoursView | null {
  if (!isRecord(value)) return null;
  const { enabled, version, zone, week, marketWeek, specialDays, limits, calendar } = value;
  const whole =
    typeof enabled === 'boolean' &&
    Number.isInteger(version) &&
    typeof zone === 'string' &&
    (week === null || isWeek(week)) &&
    isWeek(marketWeek) &&
    Array.isArray(specialDays) &&
    specialDays.every(
      (day: unknown) =>
        isRecord(day) &&
        isDate(day['date']) &&
        Array.isArray(day['periods']) &&
        day['periods'].every(isPeriod) &&
        isText(day['label']),
    ) &&
    isRecord(limits) &&
    ['periodsPerDayMax', 'specialDaysMax', 'daysAheadMax', 'closedDaysMax'].every((key) =>
      Number.isInteger(limits[key]),
    ) &&
    isRecord(calendar) &&
    Array.isArray(calendar['holidays']) &&
    calendar['holidays'].every(
      (one: unknown) =>
        isRecord(one) &&
        isDate(one['date']) &&
        typeof one['name'] === 'string' &&
        isText(one['note']),
    ) &&
    Array.isArray(calendar['occasions']) &&
    calendar['occasions'].every((one: unknown) => typeof one === 'string');
  return whole ? (value as unknown as StoreHoursView) : null;
}
