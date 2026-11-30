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
