import { Temporal } from '@mondapac/shared-kernel';
import { mayBeOpenBetween, type OpenSellerOrder } from './open-between';

const NOW = Temporal.Instant.from('2027-01-04T00:00:00Z');
const h = (hours: number) => NOW.add({ hours });
const GRACE = 24;
const order = (over: Partial<OpenSellerOrder>): OpenSellerOrder => ({
  reference: 'MP-AAAA-BBBB-1',
  deliveryMethod: 'same_day',
  deliveryWindow: null,
  paidAt: h(-1),
  acceptBy: h(1),
  acceptedAt: null,
  readyAt: null,
  readyPrepMinutes: 60,
  ...over,
});
const listed = (over: Partial<OpenSellerOrder>, from: number, to: number) =>
  mayBeOpenBetween(order(over), { from: h(from), to: h(to) }, NOW, GRACE);

describe('the open orders a closing touches (ADR-0064 decision 9)', () => {
  it('counts a scheduled order by its window: overlapping, or passed and still open', () => {
    const scheduled = (start: number, end: number) =>
      ({
        deliveryMethod: 'scheduled',
        deliveryWindow: { start: h(start), end: h(end) },
      }) as const;
    expect(listed(scheduled(30, 32), 24, 72)).toBe(true);
    expect(listed(scheduled(22, 25), 24, 72)).toBe(true);
    expect(listed(scheduled(20, 24), 24, 72)).toBe(false);
    expect(listed(scheduled(72, 74), 24, 72)).toBe(false);
    expect(listed(scheduled(-4, -2), 24, 72)).toBe(true);
  });

  it('counts an order without a window as long as it can still be open', () => {
    // Accept by 1 h, an hour of preparation, 24 h of grace: 26 h at the latest.
    expect(listed({}, 25, 72)).toBe(true);
    expect(listed({}, 26, 72)).toBe(false);
    // A pickup waits for its buyer for the grace once more.
    expect(listed({ deliveryMethod: 'pickup' }, 49, 72)).toBe(true);
    expect(listed({ deliveryMethod: 'pickup' }, 50, 72)).toBe(false);
    expect(listed({ deliveryMethod: 'pickup', readyAt: h(-1) }, 22, 72)).toBe(true);
    expect(listed({ deliveryMethod: 'pickup', readyAt: h(-1) }, 23, 72)).toBe(false);
  });

  it('always counts a ready order that waits for its courier', () => {
    expect(listed({ readyAt: h(-1) }, 500, 600)).toBe(true);
  });
});
