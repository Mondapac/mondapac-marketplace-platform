import { intlLocale } from '../i18n/locale.ts';

// What a showcase says about when a special ends. The countdown is the last 24 hours only; before
// that the card says the end date. The end is the special's real end from the API: no time is ever
// made up here.

const HOUR = 3_600_000;
const MINUTE = 60_000;

export type TimeLeft =
  | { readonly mode: 'ended' }
  | { readonly mode: 'date' }
  | { readonly mode: 'hours'; readonly hours: number; readonly minutes: number }
  | { readonly mode: 'minutes'; readonly minutes: number; readonly seconds: number };

/** How a special that ends at `endsAt` reads at `now` (both instants, in milliseconds). */
export function timeLeftOf(endsAt: number, now: number): TimeLeft {
  const left = endsAt - now;
  if (left <= 0) return { mode: 'ended' };
  if (left >= 24 * HOUR) return { mode: 'date' };
  if (left >= HOUR) {
    return {
      mode: 'hours',
      hours: Math.floor(left / HOUR),
      minutes: Math.floor((left % HOUR) / MINUTE),
    };
  }
  return {
    mode: 'minutes',
    minutes: Math.floor(left / MINUTE),
    seconds: Math.floor((left % MINUTE) / 1000),
  };
}

/** The end date as "28 Dec" (day first), in the buyer's own time zone, Latin digits. */
export function endDateOf(endsAt: number, locale: string, timeZone?: string): string {
  const parts = new Intl.DateTimeFormat(intlLocale(locale), {
    day: 'numeric',
    month: 'short',
    ...(timeZone === undefined ? {} : { timeZone }),
  }).formatToParts(new Date(endsAt));
  const day = parts.find((p) => p.type === 'day')?.value ?? '';
  const month = parts.find((p) => p.type === 'month')?.value ?? '';
  return `${day} ${month}`;
}

/**
 * Milliseconds until the text next changes: the next whole minute (second in the last hour) of
 * time left, so the change falls on a real boundary of the end time, not on the clock's minute.
 */
export function nextChangeIn(left: TimeLeft, remaining: number): number | null {
  const step = tickMs(left);
  if (step === null) return null;
  return (remaining % step || step) + 5;
}

/** How often the text changes: every second in the last hour, else once a minute. */
export function tickMs(left: TimeLeft): number | null {
  if (left.mode === 'ended') return null;
  if (left.mode === 'minutes') return 1000;
  return MINUTE;
}
