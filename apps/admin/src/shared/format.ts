import { numberLocaleOf } from '@mondapac/ui/format';
import { dateFormat } from './intl.ts';

/**
 * The zone's short name at that instant in the page's language ("MEZ"), else the Market's own
 * English one ("AEST", which most languages have no word for; "GMT+4" where there is none): a
 * language's own offset ("\u200e+۴ گرینویچ") would not read in a line of Latin figures.
 */
export function zoneLabel(date: Date, locale: string, zone: string): string {
  const nameIn = (words: string) =>
    dateFormat(words, { timeZoneName: 'short', timeZone: zone })
      .formatToParts(date)
      .find((part) => part.type === 'timeZoneName')?.value;
  const own = nameIn(locale);
  if (own !== undefined && !/^(GMT|UTC)|\p{Nd}/u.test(own)) return own;
  return nameIn(numberLocaleOf(locale)) ?? zone;
}

/** An instant from the API in UTC, labelled so; a bad value shows as a dash. */
export function formatInstant(iso: string | null, locale: string): string {
  if (iso === null) return '-';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '-';
  const text = dateFormat(locale, {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'UTC',
  }).format(date);
  return `${text} UTC`;
}

/** A compact UTC instant for a table cell ("14 Oct, 3:30 am"); the year only when not this one. */
export function shortInstant(iso: string | null, locale: string): string {
  if (iso === null) return '-';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '-';
  const sameYear = date.getUTCFullYear() === new Date().getUTCFullYear();
  return dateFormat(locale, {
    day: 'numeric',
    month: 'short',
    ...(sameYear ? {} : { year: 'numeric' }),
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'UTC',
  }).format(date);
}

/**
 * An instant in the holder's own IANA zone, labelled with the zone's short name ("9 Oct 2026,
 * 11:30 pm AEST"). A zone this runtime does not know falls back to the UTC rule of the panel.
 */
export function formatInstantInZone(iso: string | null, locale: string, zone: string): string {
  if (iso === null) return '-';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '-';
  try {
    const text = dateFormat(locale, {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      timeZone: zone,
    }).format(date);
    return `${text} ${zoneLabel(date, locale, zone)}`;
  } catch {
    return formatInstant(iso, locale);
  }
}

/**
 * A full instant on a zone's clock without the zone's name ("9 Oct 2026, 11:30 pm"): the user menu
 * and the date filter say which zone the times are in. A zone this runtime does not know reads in UTC.
 */
export function instantInZone(iso: string | null, locale: string, zone: string): string {
  if (iso === null) return '-';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '-';
  const options: Intl.DateTimeFormatOptions = {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  };
  try {
    return dateFormat(locale, { ...options, timeZone: zone }).format(date);
  } catch {
    return dateFormat(locale, { ...options, timeZone: 'UTC' }).format(date);
  }
}

/**
 * The day and the time of an instant on a zone's clock, apart ("25 Dec 2026" and "7:52 pm AEST"),
 * for a cell that shows one over the other; `named` adds the zone's short name to the time. A zone
 * this runtime does not know reads in UTC, a bad value is null.
 */
export function dayAndTime(
  iso: string,
  locale: string,
  zone: string,
  named: boolean,
): { readonly day: string; readonly time: string } | null {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  const inZone = (timeZone: string, label: boolean) => {
    const time = dateFormat(locale, { hour: 'numeric', minute: '2-digit', timeZone }).format(date);
    return {
      day: dateFormat(locale, {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        timeZone,
      }).format(date),
      time: label ? `${time} ${zoneLabel(date, locale, timeZone)}` : time,
    };
  };
  try {
    return inZone(zone, named);
  } catch {
    return inZone('UTC', named);
  }
}

/** The year of an instant on a zone's clock; UTC's for a zone this runtime does not know. */
function yearIn(date: Date, zone: string): string {
  try {
    return dateFormat('en', { year: 'numeric', numberingSystem: 'latn', timeZone: zone }).format(
      date,
    );
  } catch {
    return String(date.getUTCFullYear());
  }
}

/**
 * A compact instant in an IANA zone for a table cell ("23 Oct, 6:00 am"), without the zone name:
 * the Help panel and the account menu name the zone, not the page. A zone this runtime does not know reads in UTC.
 */
export function shortInstantInZone(
  iso: string | null,
  locale: string,
  zone: string,
  /** Adds the year when it is not this year on the zone's clock, as `shortInstant` does. */
  pastYear = false,
): string {
  if (iso === null) return '-';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '-';
  const options: Intl.DateTimeFormatOptions = {
    day: 'numeric',
    month: 'short',
    ...(pastYear && yearIn(date, zone) !== yearIn(new Date(), zone) ? { year: 'numeric' } : {}),
    hour: 'numeric',
    minute: '2-digit',
  };
  try {
    return dateFormat(locale, { ...options, timeZone: zone }).format(date);
  } catch {
    return dateFormat(locale, { ...options, timeZone: 'UTC' }).format(date);
  }
}

/** A day in an IANA zone without the time ("27 Oct"); a zone this runtime does not know reads in UTC. */
export function shortDateInZone(
  iso: string | null,
  locale: string,
  zone: string,
  /** Adds the year when it is not this year on the zone's clock. */
  otherYear = false,
): string {
  if (iso === null) return '-';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '-';
  const options: Intl.DateTimeFormatOptions = {
    day: 'numeric',
    month: 'short',
    ...(otherYear && yearIn(date, zone) !== yearIn(new Date(), zone) ? { year: 'numeric' } : {}),
  };
  try {
    return dateFormat(locale, { ...options, timeZone: zone }).format(date);
  } catch {
    return dateFormat(locale, { ...options, timeZone: 'UTC' }).format(date);
  }
}

/**
 * The zone for local days and times (ADR-0005): the holder's own when this runtime knows it,
 * otherwise the Market's, and UTC only when neither can be used.
 */
export function localZone(
  own: string | null | undefined,
  market: string | null | undefined,
): string {
  for (const zone of [own, market]) {
    // Absent or empty (an API that does not send the field yet): never the browser's own zone.
    if (zone === null || zone === undefined || zone === '') continue;
    try {
      dateFormat('en', { timeZone: zone });
      return zone;
    } catch {
      // Not a zone this runtime knows: try the next one.
    }
  }
  return 'UTC';
}

/** A day with its year in an IANA zone ("29 Oct 2026"); a zone this runtime does not know reads in UTC. */
export function dayInZone(iso: string | null, locale: string, zone: string): string {
  if (iso === null) return '-';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '-';
  const options: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' };
  try {
    return dateFormat(locale, { ...options, timeZone: zone }).format(date);
  } catch {
    return dateFormat(locale, { ...options, timeZone: 'UTC' }).format(date);
  }
}
