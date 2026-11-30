import { Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import type { OrderState } from './order';
import { alreadyOrdered, oldestLineAddedAt, paidByAnother, type CartUnit } from './repeat-checkout';

// The repeat check of a checkout (FE-20261128-checkout-idempotency-key): a cart unit that was in
// the cart when a paid order holding it was placed makes the checkout a repeat of that order.

const at = (iso: string) => Temporal.Instant.from(iso);
const unit = (offer: string, addedAt: string, variant = 'v1'): CartUnit => ({
  offerId: offer as Id<'Offer'>,
  variantId: variant as Id<'Variant'>,
  addedAt: at(addedAt),
});
const order = (
  orderId: string,
  createdAt: string,
  units: readonly [string, string][],
  status: OrderState['status'] = 'confirmed',
): OrderState =>
  ({
    id: orderId as Id<'Order'>,
    status,
    createdAt: at(createdAt),
    lines: units.map(([offerId, variantId]) => ({ offerId, variantId })),
  }) as unknown as OrderState;

describe('alreadyOrdered', () => {
  const paid = order('o1', '2026-11-29T10:00:00Z', [['a', 'v1']]);

  it('finds the paid order a unit still in the cart was ordered by', () => {
    expect(alreadyOrdered([unit('a', '2026-11-29T09:00:00Z')], [paid])).toBe(paid);
    // Added at the very instant the order was placed counts as in the cart.
    expect(alreadyOrdered([unit('a', '2026-11-29T10:00:00Z')], [paid])).toBe(paid);
  });

  it('takes a unit added again after the order was placed as a new purchase', () => {
    expect(alreadyOrdered([unit('a', '2026-11-29T10:00:01Z')], [paid])).toBeNull();
  });

  it('tells sell units apart by offer and variant', () => {
    expect(alreadyOrdered([unit('b', '2026-11-29T09:00:00Z')], [paid])).toBeNull();
    expect(alreadyOrdered([unit('a', '2026-11-29T09:00:00Z', 'v2')], [paid])).toBeNull();
  });

  it('counts only a confirmed order, never a cancelled or unpaid one', () => {
    const cart = [unit('a', '2026-11-29T09:00:00Z')];
    expect(
      alreadyOrdered(cart, [order('o2', '2026-11-29T10:00:00Z', [['a', 'v1']], 'cancelled')]),
    ).toBeNull();
    expect(
      alreadyOrdered(cart, [order('o3', '2026-11-29T10:00:00Z', [['a', 'v1']], 'pending-payment')]),
    ).toBeNull();
  });

  it('finds the order when one unit of a larger cart repeats it', () => {
    const cart = [unit('b', '2026-11-29T11:00:00Z'), unit('a', '2026-11-29T09:00:00Z')];
    expect(alreadyOrdered(cart, [paid])).toBe(paid);
  });

  it('answers null for an empty cart or no paid order', () => {
    expect(alreadyOrdered([], [paid])).toBeNull();
    expect(alreadyOrdered([unit('a', '2026-11-29T09:00:00Z')], [])).toBeNull();
  });
});

describe('oldestLineAddedAt', () => {
  it('answers the oldest line, or null for an empty cart', () => {
    expect(
      oldestLineAddedAt([unit('a', '2026-11-29T09:00:00Z'), unit('b', '2026-11-28T09:00:00Z')]),
    ).toEqual(at('2026-11-28T09:00:00Z'));
    expect(oldestLineAddedAt([])).toBeNull();
  });
});

describe('paidByAnother', () => {
  const placed = (orderId: string, createdAt: string, confirmedAt: string | null, offer = 'a') =>
    ({
      ...order(
        orderId,
        createdAt,
        [[offer, 'v1']],
        confirmedAt === null ? 'pending-payment' : 'confirmed',
      ),
      confirmedAt: confirmedAt === null ? null : at(confirmedAt),
    }) as OrderState;
  const waiting = placed('o2', '2026-11-29T10:00:00Z', null);

  it('finds an order of the same unit confirmed after this one was placed', () => {
    const first = placed('o1', '2026-11-29T09:59:00Z', '2026-11-29T10:00:30Z');
    expect(paidByAnother(waiting, [first])).toBe(first);
  });

  it('ignores one confirmed before this one was placed, another unit, or itself', () => {
    expect(
      paidByAnother(waiting, [placed('o1', '2026-11-29T09:00:00Z', '2026-11-29T09:30:00Z')]),
    ).toBeNull();
    expect(
      paidByAnother(waiting, [placed('o1', '2026-11-29T09:59:00Z', '2026-11-29T10:00:30Z', 'b')]),
    ).toBeNull();
    expect(
      paidByAnother(waiting, [
        { ...waiting, status: 'confirmed', confirmedAt: at('2026-11-29T10:01:00Z') },
      ]),
    ).toBeNull();
  });
});
