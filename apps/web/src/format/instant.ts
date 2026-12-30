import { dateLocale } from '../i18n/locale.ts';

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
  return new Intl.DateTimeFormat(dateLocale(locale), {
    day: 'numeric',
    month: 'short',
    ...(withYear ? { year: 'numeric' } : {}),
    ...(timeZone === undefined ? {} : { timeZone }),
  }).format(new Date(iso));
}

/**
 * The day and time of an instant with its zone, for a deadline a buyer must keep ("Fri, 1 Jan 2027,
 * 3:00 pm AEST"). The zone never stands alone on a new line.
 */
export function formatDeadline(iso: string, locale: string, timeZone: string): string {
  return new Intl.DateTimeFormat(dateLocale(locale), {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZone,
    timeZoneName: 'short',
  })
    .formatToParts(new Date(iso))
    .map(({ value }, at, parts) =>
      parts[at + 1]?.type === 'timeZoneName' ? value.replace(/ $/u, '\u00a0') : value,
    )
    .join('');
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
