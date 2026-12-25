import {
  addDays,
  addMinutes,
  clockLabel,
  dayLabel,
  localClock,
  localDay,
} from '../checkout/schedule.ts';
import { intlLocale } from '../i18n/locale.ts';

// When a store is open, as the API says it (`GET sellers/store-openings`), and the words a buyer
// reads. Every time is on the store's clock (ADR-0005). The rules of the hours live in the API: the
// site only words the answer. Pure: "now" is the instant the API answered at.

/** The most stores one read takes. */
export const STORE_HOURS_MAX = 20;

export interface OpenPeriod {
  readonly startMinute: number;
  readonly lengthMinutes: number;
}

export interface StoreHours {
  /** ISO instant of the answer; what "today" means in the words. */
  readonly asOf: string;
  readonly zone: string;
  readonly status: 'open' | 'busy' | 'paused' | 'closed';
  readonly openNow: boolean;
  readonly closesAt: string | null;
  readonly opensAt: string | null;
  /** The answer must not be shown past this instant. */
  readonly changesAt: string | null;
  readonly extraMinutes: number | null;
  /** Paused or closed for days: whether it takes orders for after it opens. Null: not known. */
  readonly takesOrdersForLater: boolean | null;
  readonly week: readonly (OpenPeriod & { readonly startDay: number })[];
  readonly specialDays: readonly {
    readonly date: string;
    readonly periods: readonly OpenPeriod[];
    readonly label: string | null;
  }[];
  readonly closedDays: {
    readonly firstDate: string;
    readonly lastDate: string;
    /** The store's own words. */
    readonly message: string | null;
  } | null;
}

/** The API's answer: the hours by seller id, or that the Market does not use store hours. */
export type StoreHoursAnswer =
  | { readonly enabled: false }
  | {
      readonly enabled: true;
      readonly asOf: string;
      readonly stores: Readonly<Record<string, StoreHours>>;
    };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const DATE = /^\d{4}-\d{2}-\d{2}$/u;
const STATUSES = ['open', 'busy', 'paused', 'closed'] as const;

/** Real seller ids only (the sample's are words), each once, in one order. */
export const storeHoursIds = (sellerIds: readonly (string | undefined)[]): readonly string[] =>
  [...new Set(sellerIds.flatMap((id) => (id === undefined ? [] : [id.toLowerCase()])))]
    .filter((id) => UUID.test(id))
    .sort()
    .slice(0, STORE_HOURS_MAX);

class Refused extends Error {}
const refuse = (): never => {
  throw new Refused();
};
const record = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : refuse();
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : refuse());
const instant = (value: unknown): string =>
  typeof value === 'string' && !Number.isNaN(Date.parse(value)) ? value : refuse();
const date = (value: unknown): string =>
  typeof value === 'string' && DATE.test(value) ? value : refuse();
const whole = (value: unknown, min: number, max: number): number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max
    ? value
    : refuse();
const orNull = <T>(value: unknown, read: (value: unknown) => T): T | null =>
  value === null || value === undefined ? null : read(value);
const flag = (value: unknown): boolean => (typeof value === 'boolean' ? value : refuse());
const words = (value: unknown): string => (typeof value === 'string' ? value : refuse());

const period = (value: unknown): OpenPeriod => {
  const row = record(value);
  return {
    startMinute: whole(row['startMinute'], 0, 1439),
    lengthMinutes: whole(row['lengthMinutes'], 1, 1440),
  };
};

function zoneOf(value: unknown): string {
  const zone = words(value);
  try {
    localDay(zone, new Date(0));
    return zone;
  } catch {
    return refuse();
  }
}

function hoursOf(value: unknown, asOf: string): StoreHours {
  const row = record(value);
  return {
    asOf,
    zone: zoneOf(row['zone']),
    status: STATUSES.find((one) => one === row['status']) ?? refuse(),
    openNow: flag(row['openNow']),
    closesAt: orNull(row['closesAt'], instant),
    opensAt: orNull(row['opensAt'], instant),
    changesAt: orNull(row['changesAt'], instant),
    extraMinutes: orNull(row['extraMinutes'], (n) => whole(n, 1, 1440)),
    takesOrdersForLater: orNull(row['takesOrdersForLater'], flag),
    week: list(row['week']).map((one) => ({
      startDay: whole(record(one)['startDay'], 1, 7),
      ...period(one),
    })),
    specialDays: list(row['specialDays']).map((one) => {
      const day = record(one);
      return {
        date: date(day['date']),
        periods: list(day['periods']).map(period),
        label: orNull(day['label'], words),
      };
    }),
    closedDays: orNull(row['closedDays'], (one) => {
      const closed = record(one);
      return {
        firstDate: date(closed['firstDate']),
        lastDate: date(closed['lastDate']),
        message: orNull(closed['message'], words),
      };
    }),
  };
}

/** The answer checked whole; `undefined` when it is not one. */
export function storeHoursAnswerOf(value: unknown): StoreHoursAnswer | undefined {
  try {
    const body = record(value);
    if (body['enabled'] === false) return { enabled: false };
    if (body['enabled'] !== true) return undefined;
    const asOf = instant(body['asOf']);
    const stores: Record<string, StoreHours> = {};
    for (const one of list(body['stores'])) {
      const id = words(record(one)['sellerId']).toLowerCase();
      if (!UUID.test(id)) return undefined;
      stores[id] = hoursOf(one, asOf);
    }
    return { enabled: true, asOf, stores };
  } catch (error) {
    if (error instanceof Refused) return undefined;
    throw error;
  }
}

/** The words of an instant for someone who reads them at `now`, on the store's clock. */
export interface When {
  /** "10:00 am" */
  readonly time: string;
  /** "Tue", or "Mar 25" from a week ahead on; absent for today. */
  readonly day?: string;
}

/** How many days ahead a weekday alone names one day. */
const WEEKDAY_REACH = 6;

export function whenOf(iso: string, zone: string, now: string, locale: string): When {
  const at = new Date(iso);
  const day = localDay(zone, at);
  const time = clockLabel(localClock(zone, at), locale);
  const today = localDay(zone, new Date(now));
  if (day === today) return { time };
  const near = day > today && day <= addDays(today, WEEKDAY_REACH);
  return {
    time,
    day: new Intl.DateTimeFormat(intlLocale(locale), {
      timeZone: 'UTC',
      ...(near ? { weekday: 'short' } : { day: 'numeric', month: 'short' }),
    }).format(new Date(`${day}T00:00:00Z`)),
  };
}

/** "Thu Mar 25": the day with its date, for a store that is closed for days. */
export const fullDay = (day: string, locale: string): string =>
  dayLabel(day, locale).replace(/[,\u060c]/gu, '');

const HOUR = 3_600_000;

/** Which sentence says how the store stands, with the instant it names. */
export type StoreStatusWords =
  | { readonly kind: 'open-until' | 'opens' | 'back'; readonly at: string }
  | { readonly kind: 'closed-until'; readonly at: string }
  | { readonly kind: 'open' | 'closed' }
  | { readonly kind: 'busy'; readonly minutes: number };

export function statusWordsOf(hours: StoreHours): StoreStatusWords {
  const { status, openNow, closesAt, opensAt, extraMinutes, asOf } = hours;
  if (openNow) {
    if (status === 'busy' && extraMinutes !== null) return { kind: 'busy', minutes: extraMinutes };
    // A time alone names the next such time only: a store that closes a day or more from now is open.
    return closesAt !== null && Date.parse(closesAt) - Date.parse(asOf) < 24 * HOUR
      ? { kind: 'open-until', at: closesAt }
      : { kind: 'open' };
  }
  if (opensAt === null) return { kind: 'closed' };
  if (status === 'closed') return { kind: 'closed-until', at: opensAt };
  return { kind: status === 'paused' ? 'back' : 'opens', at: opensAt };
}

/**
 * Whether a store that took itself off for now takes orders for later, and opens again soon enough
 * to be worth ordering ahead. The API must say so: a store with Instant delivery only does not.
 */
export const canOrderAhead = ({
  status,
  openNow,
  opensAt,
  asOf,
  takesOrdersForLater,
}: StoreHours): boolean =>
  takesOrdersForLater === true &&
  !openNow &&
  (status === 'paused' || status === 'closed') &&
  opensAt !== null &&
  Date.parse(opensAt) - Date.parse(asOf) < (WEEKDAY_REACH + 1) * 24 * HOUR;

/** One stretch of open time in words: its two times, and whether it ends on a later day. */
export type PeriodWords =
  | { readonly kind: 'all-day' }
  | { readonly kind: 'same-day' | 'next-day'; readonly start: string; readonly end: string };

export function periodWordsOf(
  { startMinute, lengthMinutes }: OpenPeriod,
  locale: string,
): PeriodWords {
  if (startMinute === 0 && lengthMinutes === 1440) return { kind: 'all-day' };
  const start = addMinutes('00:00', startMinute);
  return {
    // Midnight ends the day itself; past it the store closes on the next one.
    kind: startMinute + lengthMinutes > 1440 ? 'next-day' : 'same-day',
    start: clockLabel(start, locale),
    end: clockLabel(addMinutes(start, lengthMinutes), locale),
  };
}

const byStart = (a: OpenPeriod, b: OpenPeriod) => a.startMinute - b.startMinute;

/** Monday to Sunday with the hours of each day; none: closed. */
export function weekRows(
  week: StoreHours['week'],
  locale: string,
): readonly {
  readonly day: number;
  readonly name: string;
  readonly periods: readonly OpenPeriod[];
}[] {
  const name = new Intl.DateTimeFormat(intlLocale(locale), { timeZone: 'UTC', weekday: 'long' });
  // 1 January 2024 is a Monday.
  return [1, 2, 3, 4, 5, 6, 7].map((day) => ({
    day,
    name: name.format(Date.UTC(2024, 0, day)),
    periods: week.filter((one) => one.startDay === day).sort(byStart),
  }));
}
