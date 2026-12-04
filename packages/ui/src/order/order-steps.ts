// Plain functions and types, no 'use client': a server component (the admin order page) calls
// buildOrderSteps and currentOrderStep, and a function exported from a client module cannot be
// called from the server.

export type OrderStepKey = 'paid' | 'accepted' | 'ready' | 'shipped' | 'delivered';

export interface OrderStepTimes {
  readonly paidAt: string | null;
  readonly acceptedAt: string | null;
  readonly readyAt: string | null;
  readonly shippedAt: string | null;
  readonly deliveredAt: string | null;
  /** A pickup order is collected, never shipped, so it has no Shipped step. */
  readonly pickup: boolean;
}

/** The steps of an order and when each happened (null: not yet). */
export function buildOrderSteps(
  times: OrderStepTimes,
): readonly { readonly key: OrderStepKey; readonly at: string | null }[] {
  const all: { key: OrderStepKey; at: string | null }[] = [
    { key: 'paid', at: times.paidAt },
    { key: 'accepted', at: times.acceptedAt },
    { key: 'ready', at: times.readyAt },
    { key: 'shipped', at: times.shippedAt },
    { key: 'delivered', at: times.deliveredAt },
  ];
  return times.pickup ? all.filter((step) => step.key !== 'shipped') : all;
}

/** The index of the last step with a time (not a count, so a gap never lights the wrong step). */
export function currentOrderStep(steps: readonly { readonly at: string | null }[]): number {
  return Math.max(0, steps.map((step) => step.at !== null).lastIndexOf(true));
}
