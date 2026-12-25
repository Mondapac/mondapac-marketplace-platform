import { Temporal } from '@mondapac/shared-kernel';
import { acceptanceClockOf, readyPromiseOf, type AcceptanceRules } from './acceptance';
import type { DeliveryMethod } from './delivery-method';

// What a store's own opening hours and status do to a new order (ADR-0064 decisions 4 and 5) and to
// the platform's cancels of an accepted or a ready one (decision 6), once
// the Market's switch is on (`AcceptanceRules.storeHoursEnabled`); with it off, `acceptance.ts`
// alone decides, as before. The rules of the hours themselves belong to `sellers`: this file asks
// its questions through {@link StoreHours}. Status is judged at the moment the buyer places the
// order, never again at payment (decision 4). Pure: no clock, no I/O.

/** A stretch of time, from `start` up to but not including `end`. */
export interface TimeSpan {
  readonly start: Temporal.Instant;
  readonly end: Temporal.Instant;
}

/** One store's schedule, as the questions ordering asks of it. */
export interface StoreHours {
  /** The store's IANA zone. */
  readonly zone: string;
  /** Whose week it is: `market` for a store without hours of its own. */
  readonly weekOf: 'store' | 'market';
  /** Inside open time, with paused and closed time taken out. */
  isOpenAt(at: Temporal.Instant): boolean;
  /** `at` itself while open, else the next opening; null when none is found. */
  nextOpeningAt(at: Temporal.Instant): Temporal.Instant | null;
  /** When `minutes` of open time have passed since `from`; null when none is found. */
  addOpenMinutes(from: Temporal.Instant, minutes: number): Temporal.Instant | null;
  /** The stretches of a range a scheduled window may lie in, joined and cut to the range. */
  deliverySpans(from: Temporal.Instant, to: Temporal.Instant): readonly TimeSpan[];
  /** The end of the first working day after the date of `after`; null when none is found. */
  nextWorkingDayEnd(after: Temporal.Instant): Temporal.Instant | null;
  /** The preparation minutes a busy store adds to an order placed at `at`; else 0. */
  extraMinutesAt(at: Temporal.Instant): number;
}

/** The longest preparation time an order holds (minutes; the column's own bound). */
const MAX_PREP_MINUTES = 2880;

/** Whether nothing of `from` to `to` is closed to a delivery. */
function isFree(hours: StoreHours, from: Temporal.Instant, to: Temporal.Instant): boolean {
  const [span] = hours.deliverySpans(from, to);
  return span !== undefined && span.start.equals(from) && span.end.equals(to);
}

/**
 * Whether a buyer may choose `instant` or `same_day` at `at`: while the store is open. Under
 * Automatic acceptance the Market's week limits nothing, so a store that follows it is closed only
 * in the time its own special day or status covers.
 */
export function fastMethodsOpenBy(
  rules: AcceptanceRules,
  hours: StoreHours,
  at: Temporal.Instant,
): boolean {
  return rules.enabled ? hours.isOpenAt(at) : isFree(hours, at, at.add({ milliseconds: 1 }));
}

/**
 * The earliest start of a scheduled window at `at`: the seller's whole acceptance time in open
 * minutes, then the extra time of a busy store. Null: no limit. Undefined: the acceptance deadline
 * cannot be worked out, so no window is on offer (ADR-0064 decision 7).
 */
export function earliestWindowStartBy(
  rules: AcceptanceRules,
  hours: StoreHours,
  at: Temporal.Instant,
): Temporal.Instant | null | undefined {
  const extra = hours.extraMinutesAt(at);
  if (!rules.enabled) return extra === 0 ? null : at.add({ minutes: extra });
  return hours.addOpenMinutes(at, rules.businessMinutes)?.add({ minutes: extra });
}

/**
 * Whether the store takes a pickup order at `at`: it opens within `daysAhead` local days (today is
 * 0) and, under Manual acceptance, its acceptance deadline can be worked out.
 */
export function pickupOpenBy(
  rules: AcceptanceRules,
  hours: StoreHours,
  at: Temporal.Instant,
  daysAhead: number,
): boolean {
  const opening = hours.nextOpeningAt(at);
  if (opening === null) return false;
  const dateOf = (instant: Temporal.Instant) =>
    instant.toZonedDateTimeISO(hours.zone).toPlainDate();
  if (Temporal.PlainDate.compare(dateOf(opening), dateOf(at).add({ days: daysAhead })) > 0) {
    return false;
  }
  return !rules.enabled || hours.addOpenMinutes(at, rules.businessMinutes) !== null;
}

/**
 * From when a pickup order placed at `at` can be collected: the preparation time (longer while
 * busy) counted from the next opening, moved to an opening if the store has closed by then. An
 * estimate for the buyer, not a promise. Null when there is nothing to say: a store on the Market's
 * week with no special day, pause or busy time in between keeps today's answer, which names none.
 */
export function collectFromBy(
  hours: StoreHours,
  at: Temporal.Instant,
  prepMinutes: number | null,
): Temporal.Instant | null {
  const extra = hours.extraMinutesAt(at);
  const opening = hours.nextOpeningAt(at);
  if (opening === null) return null;
  const from = hours.nextOpeningAt(opening.add({ minutes: (prepMinutes ?? 0) + extra }));
  if (from === null) return null;
  if (hours.weekOf === 'market' && extra === 0) {
    // One more millisecond, so that a range of no length still asks about its instant.
    return isFree(hours, at, from.add({ milliseconds: 1 })) ? null : from;
  }
  return from;
}

/**
 * The preparation minutes frozen on a seller order placed at `at`: a busy store gets its extra
 * minutes. A scheduled order is promised for its window, so it keeps the Market's; no promise stays
 * no promise.
 */
export function prepMinutesBy(
  hours: StoreHours,
  method: DeliveryMethod,
  prepMinutes: number | null,
  at: Temporal.Instant,
): number | null {
  if (prepMinutes === null || method === 'scheduled') return prepMinutes;
  return Math.min(MAX_PREP_MINUTES, prepMinutes + hours.extraMinutesAt(at));
}

export type StoreHoursRefusal =
  /** A fast method while the store is closed or paused. */
  | 'store-closed'
  /** A pickup while the store does not open soon enough. */
  | 'no-opening-soon'
  /** A window that opens before the seller's acceptance time would end. */
  | 'window-before-acceptance'
  /** A window that is not whole inside the store's open time. */
  | 'window-outside-hours';

/** Why the store's hours or status refuse a buyer's choice placed at `at`, or null. */
export function storeHoursRefusalOf(
  rules: AcceptanceRules,
  hours: StoreHours,
  choice: { readonly method: DeliveryMethod; readonly window: TimeSpan | null },
  at: Temporal.Instant,
  pickupDaysAhead: number,
): StoreHoursRefusal | null {
  if (acceptanceClockOf(choice.method) === 'clock') {
    return fastMethodsOpenBy(rules, hours, at) ? null : 'store-closed';
  }
  if (choice.method === 'pickup') {
    return pickupOpenBy(rules, hours, at, pickupDaysAhead) ? null : 'no-opening-soon';
  }
  // A scheduled choice without a window is refused by the delivery settings before this.
  if (choice.window === null) return 'window-outside-hours';
  const earliest = earliestWindowStartBy(rules, hours, at);
  if (
    earliest === undefined ||
    (earliest !== null && Temporal.Instant.compare(choice.window.start, earliest) < 0)
  ) {
    return 'window-before-acceptance';
  }
  return isFree(hours, choice.window.start, choice.window.end) ? null : 'window-outside-hours';
}

/**
 * The end of the Market's grace from `from` (a ready promise, or a ready mark): the later of
 * `graceHours` of calendar time and the end of the store's next working day, so a store is never
 * cancelled over a day off (ADR-0064 decision 6). A store on the Market's week keeps the calendar
 * time unless its own special day, closing or pause touches the grace (decision 5).
 */
export function graceEndBy(
  hours: StoreHours,
  from: Temporal.Instant,
  graceHours: number,
): Temporal.Instant {
  const calendar = from.add({ hours: graceHours });
  // One more millisecond, so that a grace of no length still asks about its instant.
  if (hours.weekOf === 'market' && isFree(hours, from, calendar.add({ milliseconds: 1 }))) {
    return calendar;
  }
  const dayEnd = hours.nextWorkingDayEnd(from);
  return dayEnd !== null && Temporal.Instant.compare(dayEnd, calendar) > 0 ? dayEnd : calendar;
}

/** The ready deadline to store for a seller order accepted at `acceptedAt`. */
export const readyDeadlineBy = (
  hours: StoreHours,
  sellerOrder: Parameters<typeof readyPromiseOf>[0],
  acceptedAt: Temporal.Instant,
  graceHours: number,
): Temporal.Instant => graceEndBy(hours, readyPromiseOf(sellerOrder, acceptedAt), graceHours);
