import { isolate, ltr } from '@mondapac/ui/format';
import { dateFormat } from '../shared/intl.ts';
import { MAX_RATE_BPS, REASON_MAX, REASON_MIN, type RateTable } from './types.ts';

/** Basis points as a percentage with up to two decimals ("10%", "7.5%"), whole on any page. */
export const percentOf = (bps: number, locale: string): string =>
  ltr(`${percentInput(bps)}%`, locale);

/** Basis points as the text of an input ("7.5"). */
export const percentInput = (bps: number): string => String(Number((bps / 100).toFixed(2)));

/**
 * A percentage typed by a person as basis points, or null when it is not a number from 0 to 50 with
 * at most two decimals. Comma and point both work as the decimal mark.
 */
export function parsePercent(text: string): number | null {
  const clean = text.trim().replace(',', '.');
  if (!/^\d{1,2}(\.\d{1,2})?$/.test(clean)) return null;
  const bps = Math.round(Number(clean) * 100);
  return bps <= MAX_RATE_BPS ? bps : null;
}

export type ReasonProblem = 'short' | 'long';

export function reasonProblem(reason: string): ReasonProblem | null {
  // Characters, as the API counts them: an emoji is one.
  const { length } = Array.from(reason.trim());
  if (length < REASON_MIN) return 'short';
  return length > REASON_MAX ? 'long' : null;
}

/**
 * The start of a version on the clock of the Market, which its place names: "1 Jul 2027, 00:00
 * Brisbane". Not the admin's own zone: the start is a day of the Market.
 */
export function startInMarket(iso: string, locale: string, timeZone: string): string {
  const text = dateFormat(locale, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone,
  }).format(new Date(iso));
  return `${text} ${isolate(placeOf(timeZone), locale)}`;
}

/** A day of the Market in words ("1 Jul 2027"): a day has no time, so no zone moves it. */
export const marketDay = (day: string, locale: string): string =>
  dateFormat(locale, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(
    new Date(`${day}T00:00:00Z`),
  );

/** The place an IANA zone is named after ("Australia/Brisbane" is Brisbane). */
export const placeOf = (timeZone: string): string =>
  (timeZone.split('/').at(-1) ?? timeZone).replaceAll('_', ' ');

/** The day after today in the Market, as a date input holds it: the first day a version may start. */
export function firstStartDay(now: string, timeZone: string): string {
  const parts = new Map(
    dateFormat('en', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone })
      .formatToParts(new Date(now))
      .map(({ type, value }) => [type, Number(value)]),
  );
  const next = Date.UTC(parts.get('year')!, parts.get('month')! - 1, parts.get('day')! + 1);
  return new Date(next).toISOString().slice(0, 10);
}

/** One rate of a table: a tax category by its code, or one of the three others. */
export type RateRow =
  | { readonly kind: 'category'; readonly code: string }
  | { readonly kind: 'delivery' | 'commission' | 'default' };

export const rateRows = (categories: readonly { readonly code: string }[]): RateRow[] => [
  ...categories.map(({ code }) => ({ kind: 'category' as const, code })),
  { kind: 'delivery' },
  { kind: 'commission' },
  { kind: 'default' },
];

export function rateOf(rates: RateTable, row: RateRow): number | null {
  switch (row.kind) {
    case 'category':
      return rates.categoryRatesBps[row.code] ?? null;
    case 'delivery':
      return rates.deliveryRateBps;
    case 'commission':
      return rates.commissionRateBps;
    case 'default':
      return rates.defaultRateBps;
  }
}
