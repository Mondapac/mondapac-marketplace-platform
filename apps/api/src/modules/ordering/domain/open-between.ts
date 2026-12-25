import { Temporal } from '@mondapac/shared-kernel';
import type { DeliveryMethod } from './delivery-method';

/** A paid seller order that is not shipped, collected, cancelled or refunded in full. */
export interface OpenSellerOrder {
  readonly reference: string;
  readonly deliveryMethod: DeliveryMethod;
  readonly deliveryWindow: {
    readonly start: Temporal.Instant;
    readonly end: Temporal.Instant;
  } | null;
  readonly paidAt: Temporal.Instant;
  readonly acceptBy: Temporal.Instant | null;
  readonly acceptedAt: Temporal.Instant | null;
  readonly readyAt: Temporal.Instant | null;
  readonly readyPrepMinutes: number | null;
  /** The deadlines stored by the store's own hours (ADR-0064 decision 6); else null. */
  readonly readyDeadlineAt: Temporal.Instant | null;
  readonly collectDeadlineAt: Temporal.Instant | null;
}

const before = (a: Temporal.Instant, b: Temporal.Instant) => Temporal.Instant.compare(a, b) < 0;

/**
 * Whether an order open at `now` may still need the store between `from` and `to` (ADR-0064 decision
 * 9): the list a seller confirms before closing for days. A scheduled order counts by its window;
 * one whose window has passed is overdue and counts. Any other one counts until the latest time it
 * can stay open by today's deadlines: the acceptance, the preparation, and the grace once for the
 * ready mark and once more for a pickup. A stored deadline wins; `graceEnd` gives the others. In
 * doubt it counts: a row too many warns, a missing one does not. Pure.
 */
export function mayBeOpenBetween(
  order: OpenSellerOrder,
  span: { readonly from: Temporal.Instant; readonly to: Temporal.Instant },
  now: Temporal.Instant,
  graceEnd: (from: Temporal.Instant) => Temporal.Instant,
): boolean {
  if (order.deliveryMethod === 'scheduled' && order.deliveryWindow !== null) {
    const { start, end } = order.deliveryWindow;
    return before(end, now) || (before(start, span.to) && before(span.from, end));
  }
  const pickup = order.deliveryMethod === 'pickup';
  // Ready and waiting for a courier: no deadline of the platform ends that.
  if (order.readyAt !== null && !pickup) return true;
  const last =
    order.readyAt ??
    order.readyDeadlineAt ??
    graceEnd(
      (order.acceptedAt ?? order.acceptBy ?? order.paidAt).add({
        minutes: order.readyPrepMinutes ?? 0,
      }),
    );
  return before(span.from, pickup ? (order.collectDeadlineAt ?? graceEnd(last)) : last);
}
