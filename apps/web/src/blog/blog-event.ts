import { intlLocale } from '../i18n/locale.ts';
import type { BlogEvent } from './blog-model.ts';

// An event post's time on the site and in a calendar file. The time is shown in the organiser's
// zone (the event's own IANA zone, never the reader's), with the zone's short name, so a reader in
// another city reads the time the organiser means.

/** "Sat 7 Mar 2027, 6:00 – 11:00 pm AEST": the start and the end in the event's zone. */
export function eventWhen(event: BlogEvent, locale: string): string {
  const format = new Intl.DateTimeFormat(intlLocale(locale), {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: event.timeZone,
    timeZoneName: 'short',
  });
  return format.formatRange(new Date(event.startsAt), new Date(event.endsAt));
}

/** True once the event has ended (the post stays, the "Add to calendar" goes). */
export const eventEnded = (event: BlogEvent, nowMs: number): boolean =>
  Date.parse(event.endsAt) <= nowMs;

/** A text value of a calendar line: backslash, semicolon, comma and line breaks escaped. */
function icsText(value: string): string {
  return value
    .replace(/\p{Cc}/gu, (char) => (char === '\n' ? char : ''))
    .replace(/\\/gu, '\\\\')
    .replace(/;/gu, '\\;')
    .replace(/,/gu, '\\,')
    .replace(/\r?\n/gu, '\\n');
}

/** `20270307T080000Z`. */
const icsInstant = (iso: string): string =>
  new Date(iso)
    .toISOString()
    .replace(/[-:]/gu, '')
    .replace(/\.\d{3}Z$/u, 'Z');

/** A line folded at 75 octets (RFC 5545 3.1), never inside a character. */
function fold(line: string): string {
  const encoder = new TextEncoder();
  const parts: string[] = [];
  let current = '';
  let size = 0;
  for (const char of line) {
    const bytes = encoder.encode(char).length;
    const limit = parts.length === 0 ? 75 : 74;
    if (size + bytes > limit) {
      parts.push(current);
      current = '';
      size = 0;
    }
    current += char;
    size += bytes;
  }
  parts.push(current);
  return parts.join('\r\n ');
}

export interface CalendarEntry {
  /** The post id: the event's stable UID. */
  readonly id: string;
  readonly title: string;
  readonly excerpt: string;
  readonly event: BlogEvent;
  /** The post's absolute URL, when the host is known. */
  readonly url?: string;
  /** The site's host name, for the UID. */
  readonly host: string;
  /** When the file was made (ISO). */
  readonly now: string;
}

/** The `.ics` file of one event post (one VEVENT, times in UTC). */
export function calendarFile(entry: CalendarEntry): string {
  const { event } = entry;
  const where = [event.venueName, event.address].filter((part) => part !== undefined).join(', ');
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Mondapac//Blog//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${entry.id}@${entry.host.replace(/[^a-z0-9.-]/giu, '')}`,
    `DTSTAMP:${icsInstant(entry.now)}`,
    `DTSTART:${icsInstant(event.startsAt)}`,
    `DTEND:${icsInstant(event.endsAt)}`,
    `SUMMARY:${icsText(entry.title)}`,
    ...(entry.excerpt === '' ? [] : [`DESCRIPTION:${icsText(entry.excerpt)}`]),
    ...(where === '' ? [] : [`LOCATION:${icsText(where)}`]),
    ...(entry.url === undefined ? [] : [`URL:${entry.url}`]),
    `STATUS:${event.status === 'cancelled' ? 'CANCELLED' : event.status === 'postponed' ? 'TENTATIVE' : 'CONFIRMED'}`,
    'END:VEVENT',
    'END:VCALENDAR',
  ];
  return `${lines.map(fold).join('\r\n')}\r\n`;
}
