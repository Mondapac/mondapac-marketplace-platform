import { Temporal } from '@mondapac/shared-kernel';
import type { PointsAccount } from './ledger';

// When unused points end (marketing PR 6.7): so many whole months after the buyer's last purchase, at
// the end of that day in the Market. The end is written on the account some 30 days before it comes and
// never sooner than that, so there is always time for the reminders, also after the program or the
// redemption was off for a while.

/** An end is written on the account when it is this near, and is never nearer when it is written. */
export const END_KNOWN_DAYS = 30;

export interface PointsLife {
  readonly timeZone: string;
  /** Points end after this many months without a purchase. */
  readonly months: number;
  /** A published change of the program that waits to start. */
  readonly next: { readonly months: number; readonly from: Temporal.Instant } | null;
}

export interface PointsEnd {
  /** The first instant without the points: the start of a day in the Market. */
  readonly endsAt: Temporal.Instant;
  /** The months the end comes from. */
  readonly months: number;
}

const isAfter = (a: Temporal.Instant, b: Temporal.Instant) => Temporal.Instant.compare(a, b) > 0;
const later = (a: Temporal.Instant, b: Temporal.Instant) => (isAfter(a, b) ? a : b);

/** When the points end by the program, now or as it will be. */
export function endOf(activeAt: Temporal.Instant, life: PointsLife): PointsEnd {
  const { timeZone, next } = life;
  const after = (months: number): PointsEnd => ({
    endsAt: activeAt
      .toZonedDateTimeISO(timeZone)
      .toPlainDate()
      .add({ months })
      .add({ days: 1 })
      .toZonedDateTime(timeZone)
      .toInstant(),
    months,
  });
  const now = after(life.months);
  if (next === null || !isAfter(now.endsAt, next.from)) return now;
  // The change starts first. A shorter life ends nothing before it starts.
  const then = after(next.months);
  return { ...then, endsAt: later(then.endsAt, next.from) };
}

/** The start of the day after the last one an end is written for. */
const knownUntil = (life: PointsLife, now: Temporal.Instant): Temporal.Instant =>
  now
    .toZonedDateTimeISO(life.timeZone)
    .toPlainDate()
    .add({ days: END_KNOWN_DAYS + 1 })
    .toZonedDateTime(life.timeZone)
    .toInstant();

/** Points of a buyer who bought something after this do not end soon. */
export const quietSince = (life: PointsLife, now: Temporal.Instant): Temporal.Instant =>
  knownUntil(life, now)
    .toZonedDateTimeISO(life.timeZone)
    .subtract({ months: Math.min(life.months, life.next?.months ?? life.months) })
    .toInstant();

/** What the account should say about the end of its points: null while it is far away, or there are none to end. */
export function plannedEnd(
  account: PointsAccount,
  life: PointsLife,
  now: Temporal.Instant,
): Temporal.Instant | null {
  // Points on their way are of a purchase that is not over yet.
  if (account.closedAt !== null || account.available <= 0n || account.pending > 0n) return null;
  const { endsAt } = endOf(account.activeAt, life);
  const known = knownUntil(life, now);
  if (isAfter(endsAt, known)) return null;
  return later(endsAt, account.endsAt ?? known);
}

/** The last day the points can be used, in the Market: "2027-03-12". */
export const lastDayOf = (endsAt: Temporal.Instant, timeZone: string): string =>
  endsAt.toZonedDateTimeISO(timeZone).toPlainDate().subtract({ days: 1 }).toString();

/** A purchase, or points given by hand: the months start again. An older one changes nothing. */
export const keepPoints = (account: PointsAccount, at: Temporal.Instant): PointsAccount =>
  account.closedAt !== null || !isAfter(at, account.activeAt)
    ? account
    : { ...account, activeAt: at, endsAt: null };
