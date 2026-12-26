import { describe, expect, it } from 'vitest';
import { orderEvents } from './order-activity.ts';
import { order, part } from './orders-test-kit.tsx';

const READY = '2026-10-13T02:00:00.000Z';
const HANDED_OVER = '2026-10-13T03:00:00.000Z';
const kinds = (over: Parameters<typeof part>[0]) =>
  orderEvents(order({ sellerOrders: [part({ readyAt: READY, ...over })] })).map((one) => one.kind);

describe('orderEvents', () => {
  // The handover stamps both instants of a pickup part.
  it('shows a collected pickup part without a courier', () => {
    expect(
      kinds({ deliveryMethod: 'pickup', shippedAt: HANDED_OVER, deliveredAt: HANDED_OVER }),
    ).toEqual(['placed', 'paid', 'ready-pickup', 'collected']);
  });

  it('shows when a courier took a part and delivered it', () => {
    expect(kinds({ shippedAt: HANDED_OVER, deliveredAt: '2026-10-13T04:00:00.000Z' })).toEqual([
      'placed',
      'paid',
      'ready',
      'shipped',
      'delivered',
    ]);
  });
});
