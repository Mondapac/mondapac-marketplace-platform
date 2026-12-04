import { intlLocale } from '../i18n/locale.ts';

/**
 * The calendar day of an instant (an ISO date-time) in `timeZone` (the Market's, an IANA id) or,
 * without one, in the viewer's own time zone, in the request's
 * language, on the Gregorian calendar with Latin digits. For a date-time of the API; a plain
 * calendar date goes through `formatDate`.
 */
export function formatInstantDay(
  iso: string,
  locale: string,
  withYear = true,
  timeZone?: string,
): string {
  return new Intl.DateTimeFormat(intlLocale(locale), {
    day: 'numeric',
    month: 'short',
    ...(withYear ? { year: 'numeric' } : {}),
    ...(timeZone === undefined ? {} : { timeZone }),
  }).format(new Date(iso));
}

/** Whether text is an IANA time zone this runtime knows (`Australia/Brisbane`). */
export function isTimeZone(value: unknown): value is string {
  if (typeof value !== 'string' || value === '' || value.length > 64) return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}
