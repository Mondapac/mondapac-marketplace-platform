import { Temporal } from '@mondapac/shared-kernel';
import type { DeliveryMethod } from './delivery-method';

// The seller's acceptance step (seller accept flow, owner decisions of 30 Nov 2026): after payment
// each seller order waits for its seller to accept or reject it, within a deadline fixed at payment.
// `instant` and `same_day` orders wait a short clock time (AU 30 minutes); `scheduled` and `pickup`
// orders wait business time (AU 2 hours) counted only inside the Market's business hours, in the
// seller's own zone (ADR-0005: the owning party's zone). What happens when the deadline passes is
// phase 2 (the deadline jobs); this file only works the deadlines out. Pure: no clock, no I/O.

/** The Market's acceptance settings (the admin's Order acceptance settings, phase 2). */
export interface AcceptanceRules {
  /** Off: a paid seller order is accepted at payment (the step does not exist for the Market). */
  readonly enabled: boolean;
  /** The clock minutes an `instant` or `same_day` order waits for an answer. */
  readonly fastMinutes: number;
  /** The business minutes a `scheduled` or `pickup` order waits for an answer. */
  readonly businessMinutes: number;
  /**
   * The target times inside those (seller health, late acceptance; owner decision of 30 Nov 2026):
   * an order accepted after its target, or never, counts against the seller's health. Same clocks
   * as the deadlines; a target longer than its deadline is cut to the deadline.
   */
  readonly fastTargetMinutes: number;
  readonly businessTargetMinutes: number;
  readonly businessHours: BusinessHours;
  /**
   * The hours an accepted seller order may stay not ready past its ready-by promise before the
   * platform cancels and refunds it (phase 2, owner decision Q4; AU 24).
   */
  readonly readyGraceHours: number;
  /**
   * The minutes before its acceptance deadline an unanswered order's seller is reminded once;
   * 0 is off. Always below the acceptance times (the admin page checks it).
   */
  readonly reminderMinutes: number;
  /**
   * The Market's switch of ADR-0064 decision 10: orders follow each store's own opening hours and
   * status (`store-hours.ts`). Off: every store follows `businessHours`, as this file does.
   */
  readonly storeHoursEnabled: boolean;
}

/** Opening hours in the seller's zone: ISO weekdays (1 Monday .. 7 Sunday), local `HH:MM`. */
export interface BusinessHours {
  readonly days: readonly number[];
  readonly open: string;
  readonly close: string;
}

/** Which clock a delivery method's acceptance runs on. */
export function acceptanceClockOf(method: DeliveryMethod): 'clock' | 'business' {
  switch (method) {
    case 'instant':
    case 'same_day':
      return 'clock';
    case 'scheduled':
    case 'pickup':
      return 'business';
  }
}

/**
 * The most calendar days the business clock walks. Business minutes are at most 2880 (two days)
 * and a week holds at least one open day, so 21 days always reaches the deadline; past it the
 * answer is null (no deadline) rather than a guess.
 */
const MAX_DAYS = 21;

/**
 * The walk over the Market's week while orders follow the stores' own hours: as long as the walk of
 * a store's schedule (ADR-0064 decision 7), well above the longest closing.
 */
export const STORE_HOURS_WALK_DAYS = 60;

const timeOf = (text: string): Temporal.PlainTime => Temporal.PlainTime.from(text);

/**
 * The instant at which `minutes` of business time have passed since `from`, counting only the
 * open hours of `hours` in `zone`. A day saving change inside an open period counts its real
 * length (the walk is on zoned date-times). Null when the hours are malformed (no open day, or
 * open not before close) or the walk does not reach the deadline within `maxDays`.
 */
export function addBusinessMinutes(
  from: Temporal.Instant,
  minutes: number,
  hours: BusinessHours,
  zone: string,
  maxDays = MAX_DAYS,
): Temporal.Instant | null {
  if (!Number.isSafeInteger(minutes) || minutes < 0) return null;
  const open = timeOf(hours.open);
  const close = timeOf(hours.close);
  if (hours.days.length === 0 || Temporal.PlainTime.compare(open, close) >= 0) return null;
  let left = minutes * 60_000;
  const start = from.toZonedDateTimeISO(zone);
  let day = start.toPlainDate();
  for (let walked = 0; walked < maxDays; walked += 1) {
    if (hours.days.includes(day.dayOfWeek)) {
      const opensAt = day.toZonedDateTime({ timeZone: zone, plainTime: open });
      const closesAt = day.toZonedDateTime({ timeZone: zone, plainTime: close });
      // Today's open period from the later of its opening and `from`.
      const begin = Temporal.ZonedDateTime.compare(start, opensAt) > 0 ? start : opensAt;
      if (Temporal.ZonedDateTime.compare(begin, closesAt) < 0) {
        const available = closesAt.epochMilliseconds - begin.epochMilliseconds;
        if (left <= available) {
          return Temporal.Instant.fromEpochMilliseconds(begin.epochMilliseconds + left);
        }
        left -= available;
      }
    }
    day = day.add({ days: 1 });
  }
  return null;
}

/**
 * Whether `at` falls inside the open hours of `hours` in `zone` (from opening, before closing).
 * False when the hours are malformed: no open day, or open not before close.
 */
export function isWithinBusinessHours(
  at: Temporal.Instant,
  hours: BusinessHours,
  zone: string,
): boolean {
  const open = timeOf(hours.open);
  const close = timeOf(hours.close);
  if (hours.days.length === 0 || Temporal.PlainTime.compare(open, close) >= 0) return false;
  const local = at.toZonedDateTimeISO(zone);
  if (!hours.days.includes(local.dayOfWeek)) return false;
  const time = local.toPlainTime();
  return Temporal.PlainTime.compare(time, open) >= 0 && Temporal.PlainTime.compare(time, close) < 0;
}

/**
 * Whether a buyer may choose `instant` or `same_day` from this seller at `at` (owner decision of
 * 30 Nov 2026): always when the step is off (Automatic acceptance), otherwise only inside the
 * business hours in the seller's zone, so no fast order waits overnight for an answer and expires.
 */
export function fastMethodsOpen(
  rules: AcceptanceRules,
  at: Temporal.Instant,
  sellerZone: string,
): boolean {
  return !rules.enabled || isWithinBusinessHours(at, rules.businessHours, sellerZone);
}

/**
 * The earliest start of a scheduled window a buyer may choose at `at` (owner decision of 30 Nov
 * 2026): the end of the seller's full business-time acceptance counted from now, so the seller
 * always has the whole acceptance time before the window opens. Null when the step is off
 * (Automatic acceptance: no limit); undefined when the business clock cannot be worked out, which
 * a caller treats as no window on offer (fail closed).
 */
export function earliestScheduledStartOf(
  rules: AcceptanceRules,
  at: Temporal.Instant,
  sellerZone: string,
): Temporal.Instant | null | undefined {
  if (!rules.enabled) return null;
  return (
    addBusinessMinutes(at, rules.businessMinutes, rules.businessHours, sellerZone) ?? undefined
  );
}

/**
 * Why the acceptance step refuses a buyer's delivery choice at checkout, or null: a fast method
 * outside the seller's business hours, or a scheduled window that opens before the seller's
 * acceptance time would end.
 */
export function acceptanceRefusalOf(
  rules: AcceptanceRules,
  choice: {
    readonly method: DeliveryMethod;
    readonly window: { readonly start: Temporal.Instant } | null;
  },
  at: Temporal.Instant,
  sellerZone: string,
): 'outside-business-hours' | 'window-before-acceptance' | null {
  if (acceptanceClockOf(choice.method) === 'clock') {
    return fastMethodsOpen(rules, at, sellerZone) ? null : 'outside-business-hours';
  }
  if (choice.method !== 'scheduled' || choice.window === null) return null;
  const earliest = earliestScheduledStartOf(rules, at, sellerZone);
  if (earliest === null) return null;
  if (earliest === undefined) return 'window-before-acceptance';
  return Temporal.Instant.compare(choice.window.start, earliest) < 0
    ? 'window-before-acceptance'
    : null;
}

/** When `minutes` of the seller's open time have passed since `from`; null when never found. */
export type OpenMinutesClock = (from: Temporal.Instant, minutes: number) => Temporal.Instant | null;

/** The Market's business hours in the seller's zone, as a clock. */
const businessClock =
  (rules: AcceptanceRules, sellerZone: string): OpenMinutesClock =>
  (from, minutes) =>
    addBusinessMinutes(from, minutes, rules.businessHours, sellerZone);

/**
 * The seller's acceptance deadline of a seller order paid at `paidAt`: `fastMinutes` of clock
 * time for `instant` and `same_day`, `businessMinutes` of business time in the seller's zone for
 * `scheduled` and `pickup`. A scheduled order is never given a deadline after its window opens:
 * the courier is booked once it is accepted, so the answer must come before the window. Null
 * when the step is off for the Market or the business clock cannot be worked out.
 */
export function acceptByOf(
  rules: AcceptanceRules,
  sellerOrder: {
    readonly deliveryMethod: DeliveryMethod;
    readonly deliveryWindow: { readonly start: Temporal.Instant } | null;
  },
  paidAt: Temporal.Instant,
  sellerZone: string,
): Temporal.Instant | null {
  return acceptByOn(rules, sellerOrder, paidAt, businessClock(rules, sellerZone));
}

/** {@link acceptByOf} with the open minutes of `clock` (a store's own hours, ADR-0064). */
export function acceptByOn(
  rules: AcceptanceRules,
  sellerOrder: {
    readonly deliveryMethod: DeliveryMethod;
    readonly deliveryWindow: { readonly start: Temporal.Instant } | null;
  },
  paidAt: Temporal.Instant,
  clock: OpenMinutesClock,
): Temporal.Instant | null {
  if (!rules.enabled) return null;
  if (acceptanceClockOf(sellerOrder.deliveryMethod) === 'clock') {
    return paidAt.add({ minutes: rules.fastMinutes });
  }
  const by = clock(paidAt, rules.businessMinutes);
  if (by === null) return null;
  const window = sellerOrder.deliveryMethod === 'scheduled' ? sellerOrder.deliveryWindow : null;
  if (window !== null && Temporal.Instant.compare(window.start, by) < 0) {
    // Never before payment: a window that already opened leaves the deadline at payment time.
    return Temporal.Instant.compare(window.start, paidAt) > 0 ? window.start : paidAt;
  }
  return by;
}

/**
 * When the platform gives up on an accepted seller order that is still not ready (seller accept
 * flow, phase 2; owner decision Q4): `graceHours` after its ready-by promise. The promise is the
 * start of a scheduled order's window (never before the acceptance), or the acceptance plus the
 * minutes the Market gave to get it ready (none frozen: the acceptance itself). Null while it is
 * not accepted. A deadline stored at the acceptance wins and never moves (ADR-0064 decision 6). Pure.
 */
export function readyDeadlineOf(
  sellerOrder: {
    readonly acceptedAt: Temporal.Instant | null;
    readonly deliveryMethod: DeliveryMethod;
    readonly deliveryWindow: { readonly start: Temporal.Instant } | null;
    readonly readyPrepMinutes: number | null;
    /** Stored where the Market's store hours switch was on at the acceptance; else null. */
    readonly readyDeadlineAt: Temporal.Instant | null;
  },
  graceHours: number,
): Temporal.Instant | null {
  if (sellerOrder.acceptedAt === null) return null;
  return (
    sellerOrder.readyDeadlineAt ??
    readyPromiseOf(sellerOrder, sellerOrder.acceptedAt).add({ hours: graceHours })
  );
}

/** When an order accepted at `accepted` is promised to be ready (see {@link readyDeadlineOf}). */
export function readyPromiseOf(
  sellerOrder: {
    readonly deliveryMethod: DeliveryMethod;
    readonly deliveryWindow: { readonly start: Temporal.Instant } | null;
    readonly readyPrepMinutes: number | null;
  },
  accepted: Temporal.Instant,
): Temporal.Instant {
  const window = sellerOrder.deliveryMethod === 'scheduled' ? sellerOrder.deliveryWindow : null;
  if (window === null) return accepted.add({ minutes: sellerOrder.readyPrepMinutes ?? 0 });
  return Temporal.Instant.compare(window.start, accepted) > 0 ? window.start : accepted;
}

/**
 * The time by which the seller should have accepted a seller order paid at `paidAt` (seller health,
 * late acceptance): {@link acceptByOf} with the target minutes, never after the deadline `acceptBy`.
 * Null when there is no deadline (the step is off, or it could not be worked out).
 */
export function acceptTargetOf(
  rules: AcceptanceRules,
  sellerOrder: {
    readonly deliveryMethod: DeliveryMethod;
    readonly deliveryWindow: { readonly start: Temporal.Instant } | null;
  },
  paidAt: Temporal.Instant,
  sellerZone: string,
  acceptBy: Temporal.Instant | null,
): Temporal.Instant | null {
  return acceptTargetOn(rules, sellerOrder, paidAt, businessClock(rules, sellerZone), acceptBy);
}

/** {@link acceptTargetOf} with the open minutes of `clock` (a store's own hours, ADR-0064). */
export function acceptTargetOn(
  rules: AcceptanceRules,
  sellerOrder: {
    readonly deliveryMethod: DeliveryMethod;
    readonly deliveryWindow: { readonly start: Temporal.Instant } | null;
  },
  paidAt: Temporal.Instant,
  clock: OpenMinutesClock,
  acceptBy: Temporal.Instant | null,
): Temporal.Instant | null {
  if (acceptBy === null) return null;
  const target = acceptByOn(
    {
      ...rules,
      fastMinutes: rules.fastTargetMinutes,
      businessMinutes: rules.businessTargetMinutes,
    },
    sellerOrder,
    paidAt,
    clock,
  );
  if (target === null) return null;
  return Temporal.Instant.compare(target, acceptBy) > 0 ? acceptBy : target;
}

/**
 * When the platform gives up on a ready pickup order its buyer has not collected (seller accept
 * flow, phase 2, part B2): `graceHours` (the same Market setting as the ready deadline,
 * `order-ready-grace-hours`, AU 24) after it was marked ready. Null for any other order: not a
 * pickup, not ready, or no longer waiting (collected or cancelled). A deadline stored at the ready
 * mark wins and never moves (ADR-0064 decision 6). Pure.
 */
export function collectDeadlineOf(
  sellerOrder: {
    readonly deliveryMethod: DeliveryMethod;
    readonly fulfilment: string;
    readonly readyAt: Temporal.Instant | null;
    readonly cancelledAt: Temporal.Instant | null;
    /** Stored at the ready mark; null for a part made ready before the platform stored it. */
    readonly collectDeadlineAt: Temporal.Instant | null;
  },
  graceHours: number,
): Temporal.Instant | null {
  if (
    sellerOrder.deliveryMethod !== 'pickup' ||
    sellerOrder.fulfilment !== 'to-ship' ||
    sellerOrder.readyAt === null ||
    sellerOrder.cancelledAt !== null
  ) {
    return null;
  }
  return sellerOrder.collectDeadlineAt ?? sellerOrder.readyAt.add({ hours: graceHours });
}
