import { Temporal } from '@mondapac/shared-kernel';

// The automatic emails to customers (marketing plan PR 5.4): a welcome, a coupon that ends soon,
// and a customer who has been away. Each goes out by itself when its moment comes, at most once
// for that moment.

export const AUTOMATIC_MAILS = ['welcome', 'coupon-ending', 'win-back'] as const;
export type AutomaticMail = (typeof AUTOMATIC_MAILS)[number];

export const isAutomaticMail = (value: unknown): value is AutomaticMail =>
  typeof value === 'string' && (AUTOMATIC_MAILS as readonly string[]).includes(value);

/**
 * When a message goes out, as an admin set it. `startHours`: this long after the customer first
 * agreed to marketing email (`welcome`) or after the last paid order (`win-back`), or this long
 * before the first coupon ends (`coupon-ending`). `stopHours`, for a coupon only: closer to its end
 * than this the mail is no help any more.
 */
export interface AutomaticMailHours {
  readonly startHours: number;
  readonly stopHours: number | null;
}

/** The times in force; version 0 while no admin ever changed them. */
export interface AutomaticMailTimes extends AutomaticMailHours {
  readonly version: number;
  /**
   * An agreement, last order or coupon end before this instant is passed over: see
   * {@link notBeforeOf}. Null while the start never changed.
   */
  readonly notBefore: Temporal.Instant | null;
}

/** The times of a Market where nobody changed them. */
export const DEFAULT_AUTOMATIC_MAIL_TIMES: Readonly<Record<AutomaticMail, AutomaticMailTimes>> =
  Object.freeze({
    welcome: { startHours: 1, stopHours: null, version: 0, notBefore: null },
    'coupon-ending': { startHours: 72, stopHours: 12, version: 0, notBefore: null },
    'win-back': { startHours: 60 * 24, stopHours: null, version: 0, notBefore: null },
  });

/** What an admin may set (and the database CHECK): the least and most hours, and the step. */
export const AUTOMATIC_MAIL_BOUNDS = Object.freeze({
  welcome: { minHours: 1, maxHours: 72, stepHours: 1 },
  'coupon-ending': { minHours: 6, maxHours: 168, stepHours: 1 },
  'win-back': { minHours: 30 * 24, maxHours: 180 * 24, stepHours: 24 },
}) satisfies Readonly<
  Record<AutomaticMail, { minHours: number; maxHours: number; stepHours: number }>
>;

/** A coupon email is due for a day at least, so that no run is missed. */
export const MIN_COUPON_ENDING_HOURS = 24;

/**
 * How long after its start a message is still sent. Not a setting: this far end keeps a switch-on,
 * or a long stop, from mailing everybody of the past.
 */
const DUE_FOR_HOURS = Object.freeze({ welcome: 71, 'win-back': 7 * 24 });

/** The hours an admin typed, or the names of the fields that are not right. */
export function automaticMailHoursOf(
  message: AutomaticMail,
  input: { readonly startHours: unknown; readonly stopHours: unknown },
): AutomaticMailHours | readonly ('startHours' | 'stopHours')[] {
  const { minHours, maxHours, stepHours } = AUTOMATIC_MAIL_BOUNDS[message];
  const inBounds = (value: unknown): value is number =>
    typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    value >= minHours &&
    value <= maxHours &&
    value % stepHours === 0;
  const { startHours, stopHours } = input;
  if (!inBounds(startHours)) return ['startHours'];
  if (message !== 'coupon-ending') {
    return stopHours === null ? { startHours, stopHours } : ['stopHours'];
  }
  return inBounds(stopHours) && startHours - stopHours >= MIN_COUPON_ENDING_HOURS
    ? { startHours, stopHours }
    : ['stopHours'];
}

const later = (a: Temporal.Instant, b: Temporal.Instant | null): Temporal.Instant =>
  b !== null && Temporal.Instant.compare(b, a) > 0 ? b : a;

/**
 * The agreements or last orders the message is due for now, or for a coupon the ends: from `from`,
 * until before `to`. Null when there are none.
 */
export function dueWindow(
  message: AutomaticMail,
  times: AutomaticMailTimes,
  now: Temporal.Instant,
): { readonly from: Temporal.Instant; readonly to: Temporal.Instant } | null {
  const [from, to] =
    message === 'coupon-ending'
      ? [now.add({ hours: times.stopHours ?? 0 }), now.add({ hours: times.startHours })]
      : [
          now.subtract({ hours: times.startHours + DUE_FOR_HOURS[message] }),
          now.subtract({ hours: times.startHours }),
        ];
  const first = later(from, times.notBefore);
  return Temporal.Instant.compare(first, to) < 0 ? { from: first, to } : null;
}

/**
 * From which agreement, last order or coupon end on new hours count, when they are saved at `at`.
 * Only for a customer whose moment is still to come by the old hours and by the new ones. So an
 * earlier start mails nobody whose moment has passed, which could be a crowd, and a later start
 * mails nobody a second time. Those in between, and those due but not mailed yet, get no email of
 * this kind once. A coupon email that may go out closer to the end is not for the coupons that
 * were too close already.
 */
export function notBeforeOf(
  message: AutomaticMail,
  before: AutomaticMailTimes,
  next: AutomaticMailHours,
  at: Temporal.Instant,
): Temporal.Instant | null {
  if (before.startHours === next.startHours) {
    return (next.stopHours ?? 0) < (before.stopHours ?? 0)
      ? later(at.add({ hours: before.stopHours ?? 0 }), before.notBefore)
      : before.notBefore;
  }
  return later(
    message === 'coupon-ending'
      ? at.add({ hours: Math.max(before.startHours, next.startHours) })
      : at.subtract({ hours: Math.min(before.startHours, next.startHours) }),
    before.notBefore,
  );
}

/** What the two-step code to change the times is for: that message, these hours, that version. */
export const automaticMailTimesProofSubject = (
  message: AutomaticMail,
  { startHours, stopHours }: AutomaticMailHours,
  version: number,
): string => `${message}:${startHours}:${stopHours ?? '-'}:${version}`;

/** After one message, the customer gets no other of the same kind for this long. */
export const AUTOMATIC_MAIL_GAP_HOURS = 72;
/** A mail the customer's full week kept back is tried again after this long, while it is due. */
export const WEEKLY_LIMIT_RETRY_HOURS = 24;

/** Rows are kept this many days: longer than any message can be due. The admin counts cover them. */
export const AUTOMATIC_MAIL_KEPT_DAYS = 30;

/** What the two-step code to switch a message on is for: that message at that version. */
export const automaticMailProofSubject = (message: AutomaticMail, version: number): string =>
  `${message}:${version}`;

/** What became of one automatic email; `taken` is one whose send never answered. */
export const AUTOMATIC_MAIL_STATES = [
  'taken',
  'sent',
  'held-out',
  'weekly-limit',
  'no-consent',
  'no-address',
  'failed',
] as const;
export type AutomaticMailState = (typeof AUTOMATIC_MAIL_STATES)[number];

/** One kept row: what became of a message for one moment (`occasion`) of the customer. */
export interface KeptAutomaticMail {
  readonly occasion: string;
  readonly state: AutomaticMailState;
  readonly takenAt: Temporal.Instant;
}

/**
 * Whether the rows kept for a customer and a message let the next one through, whatever its
 * occasion: none in the last three days, and after a full week one try a day.
 */
export function isBlocked(kept: readonly KeptAutomaticMail[], now: Temporal.Instant): boolean {
  return kept.some(({ state, takenAt }) => {
    const hours = state === 'weekly-limit' ? WEEKLY_LIMIT_RETRY_HOURS : AUTOMATIC_MAIL_GAP_HOURS;
    return now.epochMilliseconds - takenAt.epochMilliseconds < hours * 3_600_000;
  });
}

/** What taking a message for an occasion means: a new row, a second try of its row, or nothing. */
export function nextTake(
  kept: readonly KeptAutomaticMail[],
  occasion: string,
  now: Temporal.Instant,
): 'insert' | 'retry' | null {
  if (isBlocked(kept, now)) return null;
  const same = kept.find((row) => row.occasion === occasion);
  if (same === undefined) return 'insert';
  return same.state === 'weekly-limit' ? 'retry' : null;
}

/** An instant as a customer reads it: the day, the time and the zone ("Sunday 3 January 2027 at 11:59 pm AEST"). */
export const mailInstant = (at: Temporal.Instant, locale: string, timeZone: string): string =>
  new Intl.DateTimeFormat(locale, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZone,
    timeZoneName: 'short',
  }).format(at.epochMilliseconds);

/** Basis points as a percentage without needless digits ("10%", "7.5%"). */
export const mailPercent = (bps: number): string => `${bps / 100}%`;
