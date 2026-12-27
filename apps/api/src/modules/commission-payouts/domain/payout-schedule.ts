import { Temporal } from '@mondapac/shared-kernel';
import { localTimeToMinute, PAYOUT_WEEKDAYS, type PayoutWeekday } from './payout-terms';

// The payout schedule (Phase 5 package 6d; G2 4.6): a seller is due when a slot, a weekday and an
// HH:mm in the seller's own approved operating zone, lies in `(lastSlotAt, now]`. Pure functions of
// instants and a zone; the zone is an argument, never a default, and the Market's zone is never a
// fallback (ADR-0005). Daylight saving: a local time that does not exist is moved forward to the
// first valid instant (the instant the clocks change), an ambiguous one takes the earlier instant.
// Several slots missed during a downtime give one answer, the latest, so one payout is made.

export interface ScheduleTerms {
  readonly weekdays: readonly PayoutWeekday[];
  /** HH:mm in the seller's zone. */
  readonly localTime: string;
}

/** The longest stretch looked at when a lot of slots were missed: only the latest one matters. */
const LOOK_BACK_DAYS = 400;
/** A slot is found within a week; two more days cover a day shifted by a zone change. */
const LOOK_AHEAD_DAYS = 9;

/** Whether `zone` is an IANA zone this runtime knows. */
export function isKnownZone(zone: string): boolean {
  try {
    Temporal.Instant.fromEpochMilliseconds(0).toZonedDateTimeISO(zone);
    return true;
  } catch {
    return false;
  }
}

/**
 * The instant of `localTime` on the local `date` in `zone`. A time the clocks skip is the first
 * valid instant after the gap; a time that happens twice is the first of the two.
 */
export function slotOnDate(
  date: Temporal.PlainDate,
  localTime: string,
  zone: string,
): Temporal.Instant {
  const minute = localTimeToMinute(localTime);
  if (minute === null) throw new RangeError('slotOnDate: localTime must be HH:mm');
  const wanted = date.toPlainDateTime({ hour: Math.floor(minute / 60), minute: minute % 60 });
  const earlier = wanted.toZonedDateTime(zone, { disambiguation: 'earlier' });
  if (Temporal.PlainDateTime.compare(earlier.toPlainDateTime(), wanted) === 0) {
    return earlier.toInstant();
  }
  // The wall time does not exist: `earlier` is the instant before the gap, so the next transition
  // is the end of the gap.
  const transition = earlier.getTimeZoneTransition('next');
  return (transition ?? earlier).toInstant();
}

const weekdayNumbers = (weekdays: readonly PayoutWeekday[]): ReadonlySet<number> =>
  new Set(weekdays.map((day) => PAYOUT_WEEKDAYS.indexOf(day) + 1));

/**
 * Every slot in `(after, upTo]`, oldest first. The slot of a local date is looked for from the day
 * before `after` to the day after `upTo`, so a slot moved across midnight by a zone change is not
 * missed. A window longer than {@link LOOK_BACK_DAYS} days is cut to its last days.
 */
export function slotsBetween(
  terms: ScheduleTerms,
  zone: string,
  after: Temporal.Instant,
  upTo: Temporal.Instant,
): readonly Temporal.Instant[] {
  if (Temporal.Instant.compare(upTo, after) <= 0) return [];
  const days = weekdayNumbers(terms.weekdays);
  const first =
    Temporal.Instant.compare(upTo.subtract({ hours: LOOK_BACK_DAYS * 24 }), after) > 0
      ? upTo.subtract({ hours: LOOK_BACK_DAYS * 24 })
      : after;
  let date = first.toZonedDateTimeISO(zone).toPlainDate().subtract({ days: 1 });
  const last = upTo.toZonedDateTimeISO(zone).toPlainDate().add({ days: 1 });
  const slots: Temporal.Instant[] = [];
  while (Temporal.PlainDate.compare(date, last) <= 0) {
    if (days.has(date.dayOfWeek)) {
      const slot = slotOnDate(date, terms.localTime, zone);
      if (Temporal.Instant.compare(slot, after) > 0 && Temporal.Instant.compare(slot, upTo) <= 0) {
        slots.push(slot);
      }
    }
    date = date.add({ days: 1 });
  }
  return slots.sort((a, b) => Temporal.Instant.compare(a, b));
}

/** The latest slot in `(after, upTo]`, or null when none: the seller is not due. */
export function latestSlot(
  terms: ScheduleTerms,
  zone: string,
  after: Temporal.Instant,
  upTo: Temporal.Instant,
): Temporal.Instant | null {
  const slots = slotsBetween(terms, zone, after, upTo);
  return slots[slots.length - 1] ?? null;
}

/** The first slot after `instant`. */
export function nextSlotAfter(
  terms: ScheduleTerms,
  zone: string,
  instant: Temporal.Instant,
): Temporal.Instant {
  const days = weekdayNumbers(terms.weekdays);
  if (days.size === 0) throw new RangeError('nextSlotAfter: the terms have no weekday');
  let date = instant.toZonedDateTimeISO(zone).toPlainDate().subtract({ days: 1 });
  for (let step = 0; step < LOOK_AHEAD_DAYS + 1; step += 1) {
    if (days.has(date.dayOfWeek)) {
      const slot = slotOnDate(date, terms.localTime, zone);
      if (Temporal.Instant.compare(slot, instant) > 0) return slot;
    }
    date = date.add({ days: 1 });
  }
  throw new RangeError('nextSlotAfter: no slot found within a week');
}

/** The payout days and time through time (see `DatedPayoutTerms`). */
export interface DatedSchedule {
  /** Null: the days or the time in force then are unusable. */
  scheduleAt(instant: Temporal.Instant): ScheduleTerms | null;
  /** When other days or another time start next, after an instant. */
  nextScheduleStart(after: Temporal.Instant): Temporal.Instant | null;
}

/** The days and time in force at an instant; a schedule is never guessed. */
function scheduleAt(dated: DatedSchedule, instant: Temporal.Instant): ScheduleTerms {
  const terms = dated.scheduleAt(instant);
  if (terms === null) throw new UnusablePayoutTermsError();
  return terms;
}

export class UnusablePayoutTermsError extends Error {
  constructor() {
    super('commission-payouts.terms-unavailable');
    this.name = 'UnusablePayoutTermsError';
  }
}

const A_MOMENT = { milliseconds: 1 } as const;

/**
 * The start of a schedule when the payout of that day is due there, else null. The day a schedule starts on,
 * in the seller's zone, belongs to it as a whole: a slot of that day that lies before the start is due at the
 * start, unless the schedule before already had its slot on that day. Without this a time moved to an hour
 * that has just gone by would skip a payout, and so would a start in the evening of a seller further west.
 */
function slotCarriedToStart(
  dated: DatedSchedule,
  zone: string,
  start: Temporal.Instant,
): Temporal.Instant | null {
  const date = start.toZonedDateTimeISO(zone).toPlainDate();
  const passed = (terms: ScheduleTerms): boolean =>
    weekdayNumbers(terms.weekdays).has(date.dayOfWeek) &&
    Temporal.Instant.compare(slotOnDate(date, terms.localTime, zone), start) < 0;
  const before = scheduleAt(dated, start.subtract(A_MOMENT));
  return passed(scheduleAt(dated, start)) && !passed(before) ? start : null;
}

/**
 * {@link latestSlot} over days and times that changed meanwhile: each slot belongs to the schedule in
 * force at that very slot, the new one from its start on (see {@link slotCarriedToStart}).
 */
export function latestDatedSlot(
  dated: DatedSchedule,
  zone: string,
  after: Temporal.Instant,
  upTo: Temporal.Instant,
): Temporal.Instant | null {
  let found: Temporal.Instant | null = null;
  let from = after;
  for (;;) {
    const until = dated.nextScheduleStart(from);
    const last = until === null || Temporal.Instant.compare(until, upTo) > 0;
    const end = last ? upTo : until.subtract(A_MOMENT);
    // A slot at the very start of a schedule is its own first slot.
    const open = from === after ? after : from.subtract(A_MOMENT);
    const carried = from === after ? null : slotCarriedToStart(dated, zone, from);
    found = latestSlot(scheduleAt(dated, from), zone, open, end) ?? carried ?? found;
    if (last) return found;
    from = until;
  }
}

/** {@link nextSlotAfter} over days and times that are going to change. */
export function nextDatedSlot(
  dated: DatedSchedule,
  zone: string,
  after: Temporal.Instant,
): Temporal.Instant {
  let from = after;
  let open = after;
  for (;;) {
    const slot = nextSlotAfter(scheduleAt(dated, from), zone, open);
    const until = dated.nextScheduleStart(from);
    if (until === null || Temporal.Instant.compare(slot, until) < 0) return slot;
    const carried = slotCarriedToStart(dated, zone, until);
    if (carried !== null) return carried;
    from = until;
    open = until.subtract(A_MOMENT);
  }
}

/** An approval holds at least this long, however soon the seller's next slot is. */
export const APPROVAL_HOLDS_AT_LEAST = Temporal.Duration.from({ hours: 24 });

/**
 * When an approval ends: at the seller's first slot more than {@link APPROVAL_HOLDS_AT_LEAST} after
 * it was given. A payout that has not been sent by then is planned again.
 */
export const approvalEndsAt = (
  dated: DatedSchedule,
  zone: string,
  approvedAt: Temporal.Instant,
): Temporal.Instant => nextDatedSlot(dated, zone, approvedAt.add(APPROVAL_HOLDS_AT_LEAST));

/**
 * When a seller has to be looked at again: at the next slot, or when other days or another time start if
 * that is sooner. Until then a change can still be cancelled, so nothing is worked out past its start.
 */
export function nextLookAt(
  dated: DatedSchedule,
  zone: string,
  after: Temporal.Instant,
): Temporal.Instant {
  const slot = nextDatedSlot(dated, zone, after);
  const start = dated.nextScheduleStart(after);
  return start !== null && Temporal.Instant.compare(start, slot) < 0 ? start : slot;
}
