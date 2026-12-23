import { describe, expect, it } from 'vitest';
import {
  NOT_RINGING,
  orderRingStateOf,
  stepOrderRing,
  type OrderRingRhythm,
  type OrderRingState,
  type WaitingOrders,
} from './order-ring.ts';

const orders = (over: Partial<WaitingOrders> = {}): WaitingOrders => ({
  waiting: 1,
  repeating: 1,
  remindFrom: null,
  newest: 1_000,
  ...over,
});
const RHYTHM: OrderRingRhythm = { repeat: true, firstSeconds: 10, laterSeconds: 30 };
/** Every ring, in seconds, when the panel looks each second from `from` to `to`. */
function ringsBetween(
  from: number,
  to: number,
  now: WaitingOrders,
  start = NOT_RINGING,
  rhythm = RHYTHM,
) {
  let state: OrderRingState = start;
  const rings: { at: number; share: number; reminder: boolean }[] = [];
  for (let second = from; second <= to; second += 1) {
    const step = stepOrderRing(state, now, second * 1000, rhythm);
    state = step.state;
    if (step.ring !== null) rings.push({ at: second, ...step.ring });
  }
  return { state, rings };
}

describe('stepOrderRing', () => {
  it('rings every 10 s for two minutes, then every 30 s, growing to full volume', () => {
    const { rings } = ringsBetween(0, 200, orders());
    expect(rings.map(({ at }) => at)).toEqual([
      0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110, 120, 150, 180,
    ]);
    expect(rings.slice(0, 4).map(({ share }) => share)).toEqual([0.5, 0.7, 1, 1]);
  });

  it('starts again for a new order, also when an older one is close to its deadline', () => {
    const first = ringsBetween(0, 100, orders());
    const next = orders({ waiting: 2, repeating: 2, newest: 2_000, remindFrom: 0 });
    const { rings } = ringsBetween(101, 135, next, first.state);
    expect(rings).toEqual([
      { at: 101, share: 1, reminder: false },
      { at: 116, share: 1, reminder: true },
      { at: 131, share: 1, reminder: true },
    ]);
  });

  it('does not take an older order for a new one once the newest is answered', () => {
    const { state } = ringsBetween(0, 150, orders({ waiting: 2, newest: 2_000 }));
    expect(ringsBetween(151, 185, orders(), state).rings.map(({ at }) => at)).toEqual([180]);
  });

  it('rings once for an order that does not repeat now, and starts a run when it does', () => {
    const closed = ringsBetween(0, 600, orders({ repeating: 0 }));
    expect(closed.rings).toEqual([{ at: 0, share: 0.5, reminder: false }]);
    const open = ringsBetween(601, 615, orders(), closed.state);
    expect(open.rings.map(({ at, share }) => [at, share])).toEqual([
      [601, 0.5],
      [611, 0.7],
    ]);
  });

  it('forgets the run when nothing waits, but not which order it rang for', () => {
    const { state } = ringsBetween(0, 30, orders());
    expect(
      stepOrderRing(state, orders({ waiting: 0, repeating: 0, newest: null }), 31_000, RHYTHM),
    ).toEqual({
      state: { ...NOT_RINGING, newest: 1_000 },
      ring: null,
    });
  });

  it('keeps the rhythm the platform set', () => {
    const { rings } = ringsBetween(0, 170, orders(), NOT_RINGING, {
      repeat: true,
      firstSeconds: 30,
      laterSeconds: 20,
    });
    expect(rings.map(({ at }) => at)).toEqual([0, 30, 60, 90, 120, 140, 160]);
  });

  it('without repeats rings once per new order and once close to its deadline, at full volume', () => {
    const once = { ...RHYTHM, repeat: false };
    const first = ringsBetween(0, 700, orders({ remindFrom: 600_000 }), NOT_RINGING, once);
    expect(first.rings).toEqual([
      { at: 0, share: 1, reminder: false },
      { at: 600, share: 1, reminder: true },
    ]);
    const next = orders({ waiting: 2, newest: 2_000, remindFrom: 600_000 });
    expect(ringsBetween(701, 900, next, first.state, once).rings).toEqual([
      { at: 701, share: 1, reminder: false },
    ]);
  });

  it('rings once after a sleep, not once per ring missed', () => {
    const { state } = ringsBetween(0, 30, orders());
    expect(ringsBetween(4_000, 4_029, orders(), state).rings).toHaveLength(1);
  });
});

describe('orderRingStateOf', () => {
  it('reads what was stored, and nothing else', () => {
    const { state } = ringsBetween(0, 30, orders());
    expect(orderRingStateOf(JSON.stringify(state))).toEqual(state);
    for (const bad of [null, '', 'x', 'null', '{}', '{"since":"1","rings":2}']) {
      expect(orderRingStateOf(bad)).toBe(NOT_RINGING);
    }
  });
});
