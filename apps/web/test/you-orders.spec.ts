import { describe, expect, it } from 'vitest';
import { boughtLines, MOST_BUY_AGAIN } from '../src/account/you-buy-again.tsx';
import { partTotal, recentParts } from '../src/account/you-orders.tsx';
import type { AccountOrder, OrderPart } from '../src/storefront/types.ts';

const money = (amount: number, currency = 'AUD') => ({ amount, currency });

function part(status: OrderPart['status'], extra: Partial<OrderPart> = {}): OrderPart {
  return {
    sellerId: 's',
    reference: `R-${status}`,
    sellerName: 'Shop',
    status,
    deliveryMethod: 'scheduled',
    deliveryFee: money(500),
    lines: [{ offerId: 'o1', name: 'A', category: 'meat', quantity: 2, unitPrice: money(1000) }],
    ...extra,
  };
}

function order(reference: string, parts: readonly [OrderPart, ...OrderPart[]]): AccountOrder {
  return {
    reference,
    placedOn: '2026-12-01',
    status: 'in-progress',
    deliveredTo: 'Home',
    parts,
    includedTax: money(0),
  };
}

const NOW = Date.parse('2026-12-06T08:00:00Z');

describe('recentParts', () => {
  it('parts on their way first (newest order first), then delivered in the last 14 days, newest first', () => {
    const cards = recentParts(
      [
        order('A', [
          part('delivered', {
            reference: 'A1',
            deliveredAt: '2026-12-05T02:00:00Z',
            deliveredOn: '2026-12-05',
          }),
          part('preparing', { reference: 'A2' }),
        ]),
        order('B', [
          part('delivered', { reference: 'B1', deliveredOn: '2026-11-20' }),
          part('delivered', { reference: 'B2', deliveredOn: '2026-12-06' }),
        ]),
        order('C', [part('waiting', { reference: 'C1' }), part('cancelled', { reference: 'C2' })]),
        order('D', [part('rejected'), part('expired')]),
      ],
      NOW,
    );
    expect(cards.map((c) => [c.part.reference, c.index])).toEqual([
      ['A2', 1],
      ['C1', 0],
      ['B2', 1],
      ['A1', 0],
    ]);
  });

  it('a delivered part without a date is left out; at most ten cards', () => {
    expect(recentParts([order('A', [part('delivered')])], NOW)).toEqual([]);
    const many = Array.from({ length: 12 }, (_, n) => order(`O${n}`, [part('paid')]));
    expect(recentParts(many, NOW)).toHaveLength(10);
  });
});

describe('partTotal', () => {
  it('items and delivery less what promotions took off', () => {
    expect(partTotal(part('paid', { discount: money(300), deliveryDiscount: money(500) }))).toEqual(
      money(1700),
    );
  });
});

describe('boughtLines', () => {
  const line = (offerId: string) => ({
    offerId,
    name: offerId,
    category: 'meat',
    quantity: 1,
    unitPrice: money(500),
  });
  it('delivered parts only, newest order first, each product once, only what the cart takes', () => {
    const cards = boughtLines(
      [
        order('A', [
          part('preparing', { lines: [line('going')] }),
          part('delivered', { sellerName: 'New shop', lines: [line('x'), line('gone')] }),
        ]),
        order('B', [
          part('delivered', { sellerName: 'Old shop', lines: [line('x'), line('y')] }),
          part('cancelled', { lines: [line('z')] }),
        ]),
      ],
      (id) => id !== 'gone',
    );
    expect(cards.map((c) => [c.line.offerId, c.sellerName])).toEqual([
      ['x', 'New shop'],
      ['y', 'Old shop'],
    ]);
  });
  it('at most twelve', () => {
    const lines = Array.from({ length: 20 }, (_, n) => line(`o${n}`));
    expect(boughtLines([order('A', [part('delivered', { lines })])], () => true)).toHaveLength(
      MOST_BUY_AGAIN,
    );
  });
});
