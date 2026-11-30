import { Temporal } from '@mondapac/shared-kernel';
import type { ReleaseCause, ReservationStatus } from './reservation';

// The cool-down of a repeat abandoner (anti-hoarding gap 5, option 5B; owner decision 2026-11-29;
// register row FE-20261129-reserve-cross-account-item-cap). An account that held and abandoned
// the same sell unit `count` times within `hours` cannot hold it again until `hours` after the
// last of those abandonments. Pure: the use case passes the history and the Clock's instant.

/** One ended reservation of the holder that had a line on the sell unit. */
export interface EndedHold {
  readonly status: Extract<ReservationStatus, 'released' | 'expired'>;
  readonly cause: ReleaseCause | null;
  /** When it ended (`status_changed_at`). */
  readonly at: Temporal.Instant;
}

/**
 * Which ended holds count as abandoned: an expiry, a superseded hold, which is the same sell unit
 * held again (the refresh loop that keeps the 5A window full; Mohammad, review of PR 1527), and a
 * failed payment (`payment-failed`: the buyer can fail their own card or 3DS step on purpose, so
 * leaving it out would let the hold be refreshed every few minutes; Hassan M1, review of PR 1531).
 * Never cause `customer`: only ordering records it, when it backs out of a checkout that failed on
 * the platform's side (provider down, order insert failed, discount changed, a payment already in
 * flight), and a buyer must not be cooled down by an outage (Hassan M2). Nor an order cancelled by
 * the platform (`cancelled`) or a moved Offer (`offer-moved`).
 */
const ABANDONED_CAUSES: ReadonlySet<ReleaseCause> = new Set(['superseded', 'payment-failed']);

export function isAbandoned(hold: EndedHold): boolean {
  if (hold.status === 'expired') return true;
  return hold.cause !== null && ABANDONED_CAUSES.has(hold.cause);
}

export interface CoolDownInput {
  /** The holder's ended holds of one sell unit, any order, at least the last 2 x `hours`. */
  readonly history: readonly EndedHold[];
  readonly now: Temporal.Instant;
  /** The Market's count (AU 3). */
  readonly count: number;
  /** The Market's window and cool-down length, in hours (AU 24). */
  readonly hours: number;
}

export const CoolDownPolicy = {
  /**
   * True while the holder is cooling down on this sell unit: some abandonment within the last
   * `hours` is the `count`-th of a run of `count` abandonments that all fall within `hours`.
   */
  coolingDown({ history, now, count, hours }: CoolDownInput): boolean {
    const span = Temporal.Duration.from({ hours });
    const times = history
      .filter(isAbandoned)
      .map((hold) => hold.at)
      .sort((a, b) => Temporal.Instant.compare(a, b));
    const since = now.subtract(span);
    for (let last = count - 1; last < times.length; last += 1) {
      const end = times[last]!;
      if (Temporal.Instant.compare(end, since) <= 0) continue;
      const first = times[last - count + 1]!;
      if (Temporal.Instant.compare(first, end.subtract(span)) >= 0) return true;
    }
    return false;
  },
} as const;
