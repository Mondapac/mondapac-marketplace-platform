// When the panel rings for orders that wait for an answer (panel sound, phase 1). Pure: the state is
// what the device remembers between two rings, the clock is passed in.

/** The parts of the rhythm nobody sets; the rest is an {@link OrderRingRhythm}. */
export const ORDER_RING = {
  /** The first minutes after a new order. */
  firstForMilliseconds: 120_000,
  /** Close to the answer deadline, with the reminder's own sound. */
  reminderEveryMilliseconds: 15_000,
  /** The share of the device's volume of the first rings; full after them. */
  shares: [0.5, 0.7],
} as const;

/** What the platform and the shop set (their Order alerts pages). */
export interface OrderRingRhythm {
  /** Rings until every order is answered; without it once per new order and once as a reminder. */
  readonly repeat: boolean;
  /** Seconds between two rings in the first minutes after a new order, and after them. */
  readonly firstSeconds: number;
  readonly laterSeconds: number;
}

/** The orders that wait, as the server last said; instants in milliseconds of this device's clock. */
export interface WaitingOrders {
  /** Orders waiting for an answer. */
  readonly waiting: number;
  /** Those that ring again and again now (outside business hours some ring only once). */
  readonly repeating: number;
  readonly remindFrom: number | null;
  /** When the newest was paid, on the server's clock: only compared with another one. */
  readonly newest: number | null;
}

/** What this device has rung for, shared by the panel's tabs. */
export interface OrderRingState {
  /** The newest order rung for. */
  readonly newest: number | null;
  /** When this run of rings began. */
  readonly since: number;
  /** Rings of this run so far. */
  readonly rings: number;
  /** When the next ring is due; null when nothing is to ring. */
  readonly at: number | null;
  readonly silencedUntil: number | null;
}

export const NOT_RINGING: OrderRingState = {
  newest: null,
  since: 0,
  rings: 0,
  at: null,
  silencedUntil: null,
};

export interface OrderRing {
  readonly reminder: boolean;
  /** The share of the device's volume. */
  readonly share: number;
}

/** Reads a stored {@link OrderRingState}; anything else is {@link NOT_RINGING}. */
export function orderRingStateOf(stored: string | null): OrderRingState {
  if (stored === null) return NOT_RINGING;
  try {
    const value = JSON.parse(stored) as Partial<OrderRingState> | null;
    const optional = (one: unknown) => one === null || typeof one === 'number';
    return typeof value?.since === 'number' &&
      typeof value.rings === 'number' &&
      optional(value.newest) &&
      optional(value.at) &&
      optional(value.silencedUntil)
      ? (value as OrderRingState)
      : NOT_RINGING;
  } catch {
    return NOT_RINGING;
  }
}

/**
 * What to do at `now`: whether to ring, and what to remember. A new order starts a new run, which
 * begins softly and ends a silence; an order that began to repeat (its shop opened) starts one too.
 * An order that does not repeat now rings once. A device asleep past several rings rings once.
 */
export function stepOrderRing(
  before: OrderRingState,
  orders: WaitingOrders,
  now: number,
  rhythm: OrderRingRhythm,
): { readonly state: OrderRingState; readonly ring: OrderRing | null } {
  if (orders.waiting === 0) {
    return { state: { ...NOT_RINGING, newest: before.newest }, ring: null };
  }
  const isNew = orders.newest !== null && (before.newest === null || orders.newest > before.newest);
  if (!rhythm.repeat) return stepOnce(before, orders, now, isNew);
  const run = { since: now, rings: 0, at: now };
  let state = before;
  if (isNew) state = { newest: orders.newest, ...run, silencedUntil: null };
  else if (orders.repeating === 0) return { state: { ...before, at: null }, ring: null };
  else if (before.at === null) state = { ...before, ...run };

  const { silencedUntil } = state;
  if (silencedUntil !== null && silencedUntil > now) {
    return { state: { ...state, at: silencedUntil }, ring: null };
  }
  if (state.at !== null && state.at > now) return { state, ring: null };

  const closeToDeadline = orders.remindFrom !== null && orders.remindFrom <= now;
  // The first ring of a run says "a new order", whatever the deadline of an older one.
  const reminder = closeToDeadline && state.rings > 0;
  const every = closeToDeadline
    ? ORDER_RING.reminderEveryMilliseconds
    : now - state.since < ORDER_RING.firstForMilliseconds
      ? rhythm.firstSeconds * 1_000
      : rhythm.laterSeconds * 1_000;
  return {
    state: {
      ...state,
      rings: state.rings + 1,
      at: orders.repeating === 0 ? null : now + every,
      silencedUntil: null,
    },
    ring: { reminder, share: closeToDeadline ? 1 : (ORDER_RING.shares[state.rings] ?? 1) },
  };
}

/** Without repeats: one ring for a new order, at full volume, and one when its deadline is close. */
function stepOnce(
  before: OrderRingState,
  orders: WaitingOrders,
  now: number,
  isNew: boolean,
): { readonly state: OrderRingState; readonly ring: OrderRing | null } {
  const { remindFrom } = orders;
  const upcoming = remindFrom !== null && remindFrom > now ? remindFrom : null;
  const reminds = !isNew && remindFrom !== null && upcoming === null && before.at !== null;
  const rings = isNew || reminds;
  return {
    state: {
      newest: orders.newest ?? before.newest,
      since: isNew ? now : before.since,
      rings: (isNew ? 0 : before.rings) + (rings ? 1 : 0),
      at: upcoming,
      silencedUntil: null,
    },
    ring: rings ? { reminder: reminds, share: 1 } : null,
  };
}
