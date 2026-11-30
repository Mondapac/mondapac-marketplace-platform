import type { Temporal } from '@mondapac/shared-kernel';
import { readyByOf, type SellerOrder } from './order';

/** One seller order marked ready in a window, with what its promise needs. */
export interface ReadyRecord {
  readonly readyAt: Temporal.Instant;
  /** When its seller accepted it: the start of the preparation promise. */
  readonly acceptedAt: Temporal.Instant;
  readonly deliveryMethod: SellerOrder['deliveryMethod'];
  readonly deliveryWindow: SellerOrder['deliveryWindow'];
  readonly readyPrepMinutes: number | null;
}

/**
 * The ready side of the seller health feed. Only seller orders that carry a promise count: an
 * order placed before the minutes were recorded has no ready-by time, so it is neither on time nor
 * late. An order is late when it was marked ready after its ready-by time (`readyByOf`); marked
 * ready at the ready-by moment is on time.
 */
export function readyAgainstPromise(records: readonly ReadyRecord[]): {
  readonly ready: number;
  readonly lateReady: number;
} {
  let ready = 0;
  let lateReady = 0;
  for (const record of records) {
    const by = readyByOf(record);
    if (by === null) continue;
    ready += 1;
    if (record.readyAt.epochNanoseconds > by.epochNanoseconds) lateReady += 1;
  }
  return { ready, lateReady };
}

/**
 * One seller order answered in a window against its acceptance target (seller health, late
 * acceptance): accepted (`acceptedAt`), or cancelled for want of an answer (`acceptedAt` null,
 * `answeredAt` the cancellation). Orders accepted at payment have no target and are never one.
 */
export interface AcceptRecord {
  /** When it was accepted, or cancelled for want of an answer: the time that places it in a day. */
  readonly answeredAt: Temporal.Instant;
  readonly acceptedAt: Temporal.Instant | null;
  readonly acceptTargetAt: Temporal.Instant;
}

/**
 * The acceptance side of the feed: each record is measured; it is late when it was never accepted
 * or accepted after its target. Accepted at the target moment is on time.
 */
export function acceptAgainstTarget(records: readonly AcceptRecord[]): {
  readonly accepted: number;
  readonly lateAccept: number;
} {
  let lateAccept = 0;
  for (const record of records) {
    if (
      record.acceptedAt === null ||
      record.acceptedAt.epochNanoseconds > record.acceptTargetAt.epochNanoseconds
    ) {
      lateAccept += 1;
    }
  }
  return { accepted: records.length, lateAccept };
}

/** A half-open window of instants: `from` included, `to` excluded. */
export interface HealthWindow {
  readonly from: Temporal.Instant;
  readonly to: Temporal.Instant;
}

/** The counters of one window for the seller health feed. */
export interface SellerOrderHealthCount {
  /** Seller orders whose order was paid in the window. */
  readonly paid: number;
  /** Seller orders marked ready in the window that carry a promise. */
  readonly ready: number;
  /** Of those, the ones marked ready after the ready-by time. */
  readonly lateReady: number;
  /** Seller orders accepted, or cancelled for want of an answer, in the window, with a target. */
  readonly accepted: number;
  /** Of those, the ones accepted after the target or never. */
  readonly lateAccept: number;
}

const within = (at: Temporal.Instant, w: HealthWindow): boolean =>
  at.epochNanoseconds >= w.from.epochNanoseconds && at.epochNanoseconds < w.to.epochNanoseconds;

/**
 * Buckets what one read gave for the whole span into the windows asked for, in their order. A
 * paid, ready or answered time outside every window is ignored.
 */
export function bucketSellerHealth(
  rows: {
    readonly paidAt: readonly Temporal.Instant[];
    readonly ready: readonly ReadyRecord[];
    readonly accept: readonly AcceptRecord[];
  },
  windows: readonly HealthWindow[],
): readonly SellerOrderHealthCount[] {
  return windows.map((w) => {
    const { ready, lateReady } = readyAgainstPromise(
      rows.ready.filter((r) => within(r.readyAt, w)),
    );
    const { accepted, lateAccept } = acceptAgainstTarget(
      rows.accept.filter((r) => within(r.answeredAt, w)),
    );
    return {
      paid: rows.paidAt.filter((at) => within(at, w)).length,
      ready,
      lateReady,
      accepted,
      lateAccept,
    };
  });
}
