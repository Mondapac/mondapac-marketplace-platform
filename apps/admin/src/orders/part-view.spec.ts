import { describe, expect, it } from 'vitest';
import { deadlineOf, inChip, leadPart, nextStepOf, stateOf, visibleParts } from './part-view.ts';
import type { AdminOrderPart } from './types.ts';

const part = (over: Partial<AdminOrderPart> = {}): AdminOrderPart => ({
  sellerOrderId: `s-${Math.random()}`,
  reference: 'MP-7K3D-9QXA-1',
  sellerId: 'seller-1',
  storeName: 'Al Noor',
  stage: 'to-prepare',
  deliveryMethod: 'scheduled',
  deliveryAttention: null,
  costOverCap: false,
  acceptBy: null,
  collectBy: null,
  ...over,
});

describe('the seller parts of an Orders row', () => {
  it('say a delivery problem before the stage, and Unknown for a stage this panel lacks', () => {
    expect(stateOf(part({ deliveryAttention: 'carrier-exception' }))).toEqual({
      kind: 'problem',
      code: 'carrier-exception',
    });
    expect(stateOf(part({ stage: 'ready' }))).toEqual({ kind: 'stage', stage: 'ready' });
    expect(stateOf(part({ stage: null }))).toEqual({ kind: 'unpaid' });
    expect(stateOf(part({ stage: 'teleported' }))).toEqual({ kind: 'unknown' });
  });

  it('find the part that put the order in the chip on show', () => {
    const pickup = part({ stage: 'ready', deliveryMethod: 'pickup' });
    expect(inChip(pickup, 'pickup-waiting')).toBe(true);
    expect(inChip(part({ stage: 'ready' }), 'pickup-waiting')).toBe(false);
    expect(inChip(part({ stage: null }), 'awaiting-payment')).toBe(true);
    expect(inChip(part({ costOverCap: true }), 'cost-over-cap')).toBe(true);
    expect(inChip(part({ deliveryAttention: 'no-carrier' }), 'courier-problems')).toBe(true);
    expect(inChip(part({ stage: 'shipped' }), 'shipped')).toBe(true);
    expect(inChip(part({ stage: 'shipped' }), 'all')).toBe(false);
  });

  it('show two badges, and with more keep a problem or chip part visible, never hidden', () => {
    const parts = [
      part({ storeName: 'A' }),
      part({ storeName: 'B' }),
      part({ storeName: 'C', deliveryAttention: 'carrier-cancelled' }),
      part({ storeName: 'D', stage: 'awaiting-acceptance' }),
    ];
    expect(visibleParts(parts.slice(0, 2), 'all').hidden).toHaveLength(0);
    const all = visibleParts(parts, 'all');
    expect(all.shown.map((p) => p.storeName)).toEqual(['A', 'C']);
    expect(all.hidden.map((p) => p.storeName)).toEqual(['B', 'D']);
    const chip = visibleParts(parts, 'awaiting-acceptance');
    expect(chip.shown.map((p) => p.storeName)).toEqual(['C', 'D']);
    expect(chip.hidden.map((p) => p.storeName)).toEqual(['A', 'B']);
  });

  it('read the next step from the lead part: problem, cost, chip, then the most urgent stage', () => {
    const shipped = part({ stage: 'shipped' });
    const waiting = part({ stage: 'awaiting-acceptance' });
    const problem = part({ stage: 'ready', deliveryAttention: 'no-carrier' });
    const cost = part({ costOverCap: true });
    expect(leadPart([shipped, waiting], 'all')).toBe(waiting);
    expect(leadPart([shipped, waiting, problem], 'all')).toBe(problem);
    expect(leadPart([shipped, cost, waiting], 'all')).toBe(cost);
    expect(leadPart([waiting, shipped], 'shipped')).toBe(shipped);
    expect(leadPart([], 'all')).toBeNull();
    expect(nextStepOf(problem)).toBe('check-delivery');
    expect(nextStepOf(cost)).toBe('review-cost');
    expect(nextStepOf(waiting)).toBe('wait-seller');
    expect(nextStepOf(part({ stage: 'ready', deliveryMethod: 'pickup' }))).toBe(
      'wait-buyer-collect',
    );
    expect(nextStepOf(part({ stage: 'ready' }))).toBe('wait-courier');
    expect(nextStepOf(part({ stage: null }))).toBe('wait-payment');
    expect(nextStepOf(part({ stage: 'delivered' }))).toBe('none');
    expect(nextStepOf(null)).toBe('none');
  });

  it('name the kind of the nearest deadline from the part that owns it', () => {
    const accept = part({ acceptBy: '2026-12-04T03:40:00.000Z' });
    const collect = part({ collectBy: '2026-12-05T03:00:00.000Z' });
    expect(
      deadlineOf({ parts: [accept, collect], nextDeadline: '2026-12-04T03:40:00.000Z' }),
    ).toEqual({
      at: '2026-12-04T03:40:00.000Z',
      kind: 'accept-by',
    });
    expect(
      deadlineOf({ parts: [accept, collect], nextDeadline: '2026-12-05T03:00:00.000Z' })?.kind,
    ).toBe('collect-by');
    expect(deadlineOf({ parts: [accept], nextDeadline: null })).toBeNull();
  });
});
