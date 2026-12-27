import { Temporal } from '@mondapac/shared-kernel';

// The limits of every marketing mail (marketing plan PR 5.3): so many in so many days to one
// customer, all kinds together, and none in the Market's quiet hours. The numbers are the law and tax
// rule `marketing-mail` (ADR-0076). Order mails are not marketing.

/**
 * The slots of a customer are kept this many days after their last marketing mail: the longest
 * window the rule allows (facade-marketing-mail-rules.spec), so no mail inside one is forgotten.
 */
export const MARKETING_MAIL_SLOT_RETENTION_DAYS = 30;

const DAY_MS = 24 * 60 * 60 * 1000;

/** The instants of a customer's last two marketing mails; `previous` is never after `latest`. */
export interface MarketingMailSlots {
  readonly previous: Temporal.Instant | null;
  readonly latest: Temporal.Instant;
}

/** A daily window in the Market's time, `HH:mm`; it may pass midnight. */
export interface QuietHours {
  readonly from: string;
  readonly until: string;
}

export interface MarketingMailLimits {
  /** Marketing messages one customer gets at most within `windowDays`: 1 or 2, as many as are kept. */
  readonly perWindow: number;
  readonly windowDays: number;
  readonly quiet: QuietHours;
}

/**
 * The slots after one more mail at `now`, or null when the window is full: with two allowed, a
 * third mail has to wait until the older one has left the window; with one, a second waits for the
 * latest. A clock that is a little behind
 * another node's never puts the new mail before the last one.
 */
export function withOneMore(
  slots: MarketingMailSlots | null,
  now: Temporal.Instant,
  { perWindow, windowDays }: Pick<MarketingMailLimits, 'perWindow' | 'windowDays'>,
): MarketingMailSlots | null {
  if (slots === null) return { previous: null, latest: now };
  const { previous, latest } = slots;
  const oldest = perWindow > 1 ? previous : latest;
  if (oldest !== null && now.epochMilliseconds - oldest.epochMilliseconds < windowDays * DAY_MS) {
    return null;
  }
  return { previous: latest, latest: Temporal.Instant.compare(now, latest) < 0 ? latest : now };
}

/**
 * The slots without the mail taken at `at` (it was not sent); null when none is left. Only that
 * mail leaves: a mail another job took meanwhile stays counted.
 */
export function withoutOne(
  slots: MarketingMailSlots,
  at: Temporal.Instant,
): MarketingMailSlots | null {
  const { previous, latest } = slots;
  if (latest.equals(at)) return previous === null ? null : { previous: null, latest: previous };
  if (previous !== null && previous.equals(at)) return { previous: null, latest };
  return slots;
}

/** Whether `now` falls in the quiet hours of a place in `timezone`; its start is quiet, its end is not. */
export function isQuietTime(now: Temporal.Instant, timezone: string, quiet: QuietHours): boolean {
  const local = now.toZonedDateTimeISO(timezone).toPlainTime();
  const from = Temporal.PlainTime.from(quiet.from);
  const until = Temporal.PlainTime.from(quiet.until);
  const afterStart = Temporal.PlainTime.compare(local, from) >= 0;
  const beforeEnd = Temporal.PlainTime.compare(local, until) < 0;
  return Temporal.PlainTime.compare(from, until) <= 0
    ? afterStart && beforeEnd
    : afterStart || beforeEnd;
}

/**
 * When the next quiet hours of a place in `timezone` begin after `now`; null for a window that
 * never is. On a day whose start is skipped by a clock change it is the first instant after.
 */
export function nextQuietStart(
  now: Temporal.Instant,
  timezone: string,
  quiet: QuietHours,
): Temporal.Instant | null {
  if (quiet.from === quiet.until) return null;
  const local = now.toZonedDateTimeISO(timezone);
  const from = Temporal.PlainTime.from(quiet.from);
  const today = local.withPlainTime(from);
  const next =
    Temporal.ZonedDateTime.compare(today, local) > 0
      ? today
      : local.add({ days: 1 }).withPlainTime(from);
  return next.toInstant();
}
