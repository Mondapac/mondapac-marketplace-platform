import { Temporal } from '@mondapac/shared-kernel';
import { parseMarketDay, type MarketDay } from './facts';

// The month end package (accounting 3.2; docs/modules/reporting/notes.md, "Month end package"): which
// month, and when. Pure rules.

/** A calendar month of the Market, `YYYY-MM`. */
export type MonthEndMonth = string & { readonly __brand: 'MonthEndMonth' };

/** How far back an admin can ask for a package. */
export const MONTH_END_MAX_MONTHS_BACK = 84;
/** The ended months the worker makes a package of by itself. */
export const MONTH_END_AUTOMATIC_MONTHS = 3;
/**
 * The day of the next month from which the worker makes it: the nightly comparison with Stripe looks at a
 * day again on the three nights after it, so by the fourth the last day of the month has its final answer.
 */
export const MONTH_END_AUTOMATIC_DAY = 4;
/** How often the worker tries one month by itself, and how long it waits in between. */
export const MONTH_END_AUTOMATIC_TRIES = 3;
export const MONTH_END_RETRY_HOURS = 12;

const MONTH = /^20\d{2}-(?:0[1-9]|1[0-2])$/;

export function parseMonthEndMonth(text: unknown): MonthEndMonth | null {
  return typeof text === 'string' && MONTH.test(text) ? (text as MonthEndMonth) : null;
}

const yearMonth = (month: MonthEndMonth) => Temporal.PlainYearMonth.from(month);
const monthOf = (value: Temporal.PlainYearMonth | Temporal.PlainDate) =>
  value.toString().slice(0, 7) as MonthEndMonth;

/** The month `back` months before the one `today` is in. */
export function monthBefore(today: MarketDay, back: number): MonthEndMonth {
  return monthOf(Temporal.PlainDate.from(today).with({ day: 1 }).subtract({ months: back }));
}

export function monthOfDay(day: MarketDay): MonthEndMonth {
  return day.slice(0, 7) as MonthEndMonth;
}

/** Whether an admin may ask for the month: it has ended, and is not too long ago. */
export function mayAskFor(month: MonthEndMonth, today: MarketDay): boolean {
  return month < monthBefore(today, 0) && month >= monthBefore(today, MONTH_END_MAX_MONTHS_BACK);
}

/** The months the worker should have a package of today, oldest first; none before the first sale. */
export function automaticMonths(
  today: MarketDay,
  firstMonth: MonthEndMonth | null,
): readonly MonthEndMonth[] {
  if (firstMonth === null) return [];
  const latest = Temporal.PlainDate.from(today).day >= MONTH_END_AUTOMATIC_DAY ? 1 : 2;
  return Array.from({ length: MONTH_END_AUTOMATIC_MONTHS }, (_, n) =>
    monthBefore(today, latest + MONTH_END_AUTOMATIC_MONTHS - 1 - n),
  ).filter((month) => month >= firstMonth);
}

/** The day from which the worker's own package of the month is due. */
export function automaticDay(month: MonthEndMonth): MarketDay {
  const next = yearMonth(month).add({ months: 1 });
  return parseMarketDay(next.toPlainDate({ day: MONTH_END_AUTOMATIC_DAY }).toString());
}

export interface MonthEndWindow {
  readonly month: MonthEndMonth;
  readonly firstDay: MarketDay;
  readonly lastDay: MarketDay;
  /** The start of the first day, and of the day after the last, in the Market's zone. */
  readonly from: Temporal.Instant;
  readonly to: Temporal.Instant;
}

export function monthEndWindow(month: MonthEndMonth, zone: string): MonthEndWindow {
  const first = yearMonth(month).toPlainDate({ day: 1 });
  const next = first.add({ months: 1 });
  return {
    month,
    firstDay: parseMarketDay(first.toString()),
    lastDay: parseMarketDay(next.subtract({ days: 1 }).toString()),
    from: first.toZonedDateTime(zone).toInstant(),
    to: next.toZonedDateTime(zone).toInstant(),
  };
}

/** Every day of the month, in order. */
export function daysOf({ firstDay, lastDay }: MonthEndWindow): readonly MarketDay[] {
  const first = Temporal.PlainDate.from(firstDay);
  const count = Temporal.PlainDate.from(lastDay).day;
  return Array.from({ length: count }, (_, n) => parseMarketDay(first.add({ days: n }).toString()));
}
