// The shop's answer window: how long is left until `acceptBy`, worked out from a clock the caller
// passes in (the panel's clock ticks; tests fix it). Pure: no I/O.

export type DeadlineLeft =
  | { readonly kind: 'left'; readonly hours: number; readonly minutes: number }
  /** Less than a minute left. */
  | { readonly kind: 'soon' }
  /** The deadline passed; the platform cancels and refunds the order on its next check. */
  | { readonly kind: 'overdue' };

/** What is left of the answer window at `now` (epoch milliseconds); null for an unreadable instant. */
export function deadlineLeft(acceptBy: string, now: number): DeadlineLeft | null {
  const by = Date.parse(acceptBy);
  if (!Number.isFinite(by)) return null;
  const left = by - now;
  if (left <= 0) return { kind: 'overdue' };
  if (left < 60_000) return { kind: 'soon' };
  const total = Math.floor(left / 60_000);
  return { kind: 'left', hours: Math.floor(total / 60), minutes: total % 60 };
}

/** Under this many minutes left the countdown reads as urgent. */
export const URGENT_MINUTES = 10;

export const isUrgent = (left: DeadlineLeft): boolean =>
  left.kind === 'left' ? left.hours === 0 && left.minutes < URGENT_MINUTES : true;

/** How much of the order's own answer window is left, as a colour band for the deadline bar. */
export type DeadlineBand = 'green' | 'orange' | 'red';

export interface DeadlineShare {
  /** The share of the window still left, 0 to 1 (0 once overdue). */
  readonly fraction: number;
  readonly band: DeadlineBand;
}

/**
 * The share of this order's own window (from `windowStart`, the payment, to `acceptBy`) that is
 * left at `now`: more than two thirds is green, one to two thirds orange, the last third red, and
 * an overdue order is a full red bar. An unreadable instant or an empty window reads as overdue
 * only once the deadline passed, otherwise as red (the safe, loud band). Pure: no I/O.
 */
export function deadlineShare(
  acceptBy: string,
  windowStart: string,
  now: number,
): DeadlineShare | null {
  const by = Date.parse(acceptBy);
  if (!Number.isFinite(by)) return null;
  if (by - now <= 0) return { fraction: 1, band: 'red' };
  const start = Date.parse(windowStart);
  const total = by - start;
  if (!Number.isFinite(start) || total <= 0) return { fraction: 0, band: 'red' };
  const fraction = Math.min(1, Math.max(0, (by - now) / total));
  const band: DeadlineBand = fraction > 2 / 3 ? 'green' : fraction > 1 / 3 ? 'orange' : 'red';
  return { fraction, band };
}
