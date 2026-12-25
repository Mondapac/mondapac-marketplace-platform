import { dateFormat } from '../shared/intl.ts';
import { formatInZone, resolveZone, zoneName } from '../price/zone-time.ts';

/**
 * An instant from the API shown in the seller's zone and labelled with the zone's short name
 * ("9 Oct 2026, 11:30 pm AEST"). With no zone, or one this runtime does not know, it is UTC and
 * labelled so.
 */
export function formatInstant(iso: string | null, locale: string, zone?: string | null): string {
  return formatInZone(iso, resolveZone(zone), locale);
}

/** A calendar day `YYYY-MM-DD`, which has no zone ("9 Oct 2026"); the text itself when it is none. */
export function formatDay(day: string, locale: string): string {
  const date = new Date(`${day}T00:00:00Z`);
  return Number.isNaN(date.getTime())
    ? day
    : dateFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(date);
}

/** A compact instant in the seller's zone for a table cell ("14 Oct, 3:30 am AEST"); the year only when not this one. */
export function shortInstant(iso: string, locale: string, zone?: string | null): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '-';
  const timeZone = resolveZone(zone);
  const yearIn = (instant: Date) =>
    dateFormat('en', { year: 'numeric', numberingSystem: 'latn', timeZone }).format(instant);
  const sameYear = yearIn(date) === yearIn(new Date());
  const text = dateFormat(locale, {
    day: 'numeric',
    month: 'short',
    ...(sameYear ? {} : { year: 'numeric' }),
    hour: 'numeric',
    minute: '2-digit',
    timeZone,
  }).format(date);
  return `${text} ${zoneName(date, locale, timeZone)}`;
}

/**
 * A time window in the seller's zone, collapsed when it sits on one day ("26 Oct, 1:00 to 3:00 pm
 * AEST") and spelled out in full when it crosses midnight. The year shows only when it is not this one.
 */
export function windowRange(
  startIso: string,
  endIso: string,
  locale: string,
  zone?: string | null,
): string {
  const start = new Date(startIso);
  const end = new Date(endIso);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return '-';
  const timeZone = resolveZone(zone);
  const yearIn = (instant: Date) =>
    dateFormat('en', { year: 'numeric', numberingSystem: 'latn', timeZone }).format(instant);
  const sameYear = yearIn(start) === yearIn(new Date());
  const range = dateFormat(locale, {
    day: 'numeric',
    month: 'short',
    ...(sameYear ? {} : { year: 'numeric' }),
    hour: 'numeric',
    minute: '2-digit',
    timeZone,
  }).formatRange(start, end);
  return `${range} ${zoneName(end, locale, timeZone)}`;
}

/** A status or code from the API as a translation key suffix; unknown values map to `unknown`. */
export function known(value: string, allowed: readonly string[]): string {
  return allowed.includes(value) ? value : 'unknown';
}

export const PRODUCT_STATUSES = [
  'draft',
  'unpublished',
  'published',
  'matched',
  'retired',
] as const;
export const OFFER_STATUSES = [
  'draft',
  'pending-first-publish',
  'changes-needed',
  'published',
] as const;

/** Words that stay in capitals when a code is shown as text (tax and trade acronyms). */
const ACRONYMS = new Set(['gst', 'vat', 'abn', 'sku', 'gtin', 'upc', 'ean', 'isbn']);

/**
 * A code from the API as readable text when no translation names it (`dry-goods` to
 * `Dry goods`, `gst-free-food` to `GST free food`).
 */
export function readable(code: string): string {
  const text = code.replace(/[-_]+/g, ' ').trim();
  if (text === '') return code;
  const words = text
    .split(' ')
    .map((word) => (ACRONYMS.has(word.toLowerCase()) ? word.toUpperCase() : word));
  const first = words[0] ?? '';
  words[0] = first.charAt(0).toUpperCase() + first.slice(1);
  return words.join(' ');
}
