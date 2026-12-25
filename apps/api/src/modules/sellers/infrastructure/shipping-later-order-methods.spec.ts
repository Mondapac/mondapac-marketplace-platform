import { err, ok, type Id } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import type { SellerDeliveryAvailability } from '../../shipping';
import { LateBoundLaterOrderMethods } from './late-bound-later-order-methods';
import { ShippingLaterOrderMethods } from './shipping-later-order-methods';

const SELLER = '0198a2c4-7d1e-7b3a-9c55-2f6e8a1b4d90' as Id<'Seller'>;
const context = testCallContext(testMarketContext('AU', 'default'), 'anonymous', 'later-methods-1');
const METHODS = ['instant', 'same-day', 'scheduled', 'pickup'] as const;

const readerOf = (open: readonly string[]) =>
  new ShippingLaterOrderMethods({
    deliveryAvailability: () =>
      Promise.resolve(
        ok(
          new Map([
            [
              SELLER,
              {
                sellerId: SELLER,
                zone: 'Australia/Brisbane',
                methods: METHODS.map((method) => ({
                  method,
                  available: open.includes(method),
                  reason: open.includes(method) ? null : 'seller-unsupported',
                })),
                sameDayCutoff: '14:00',
                scheduledDaysAhead: 5,
                scheduledWindowMinutes: 120,
              } as unknown as SellerDeliveryAvailability,
            ],
          ]),
        ),
      ),
  });

describe('what a store offers for a later order', () => {
  it.each([
    [['instant', 'same-day'], { pickup: false, scheduledDaysAhead: null }],
    [['instant', 'scheduled'], { pickup: false, scheduledDaysAhead: 5 }],
    [['pickup'], { pickup: true, scheduledDaysAhead: null }],
  ])('with %j open answers %j', async (open, expected) => {
    expect((await readerOf(open).of(context, [SELLER]))?.get(SELLER)).toEqual(expected);
  });

  it('knows nothing when shipping cannot be read, or before it is bound', async () => {
    const down = new ShippingLaterOrderMethods({
      deliveryAvailability: () => Promise.resolve(err({ code: 'shipping.unavailable' })),
    });
    expect(await down.of(context, [SELLER])).toBeNull();
    const late = new LateBoundLaterOrderMethods();
    expect(await late.of(context, [SELLER])).toBeNull();
    late.bind(readerOf(['pickup']));
    expect((await late.of(context, [SELLER]))?.get(SELLER)?.pickup).toBe(true);
    expect(() => late.bind(down)).toThrow('already bound');
  });
});
