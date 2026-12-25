import { Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import {
  discountUseRowsOf,
  spread,
  type DiscountedOrder,
  type DiscountedSellerOrder,
  type DiscountUseSource,
} from './discount-use';

const ORDER = 'order-1' as Id<'Order'>;
const [S1, S2] = ['seller-1' as Id<'Seller'>, 'seller-2' as Id<'Seller'>];
const [P1, P2] = ['part-1' as Id<'SellerOrder'>, 'part-2' as Id<'SellerOrder'>];
const NONE = { sellerShare: 0n, platformShare: 0n };

const sellerOrder = (over: Partial<DiscountedSellerOrder> = {}): DiscountedSellerOrder => ({
  sellerOrderId: P1,
  sellerId: S1,
  goodsAmount: 10_000n,
  discount: NONE,
  returned: NONE,
  ...over,
});
/** A platform discount of 900 on the goods, unless told otherwise. */
const use = (over: Partial<DiscountUseSource> = {}): DiscountUseSource => ({
  orderId: ORDER,
  key: 'a',
  kind: 'promotion',
  ownerSellerId: null,
  onDelivery: false,
  currency: 'AUD',
  amount: 900n,
  sellerShare: 0n,
  platformShare: 900n,
  confirmedAt: Temporal.Instant.from('2026-11-20T00:00:00Z'),
  released: false,
  sellers: null,
  ...over,
});
const part = (sellerId: Id<'Seller'>, platformShare: bigint, sellerShare = 0n) => ({
  sellerId,
  onDelivery: false,
  amount: platformShare + sellerShare,
  platformShare,
  sellerShare,
});
const order = (
  uses: readonly DiscountUseSource[],
  sellerOrders: readonly DiscountedSellerOrder[],
): DiscountedOrder => ({ orderId: ORDER, uses, sellerOrders });

describe('spread', () => {
  it('adds up to the total, the units left to the largest remainders, then the earlier part', () => {
    expect(
      spread(
        10n,
        [1n, 1n, 1n].map((n) => n * 10n),
      ),
    ).toEqual([4n, 3n, 3n]);
    expect(spread(7n, [1n, 2n, 4n])).toEqual([1n, 2n, 4n]);
    expect(spread(100n, [333n, 667n])).toEqual([33n, 67n]);
  });

  it('never passes a weight, and gives nothing without a total or weights', () => {
    expect(spread(50n, [10n, 20n])).toEqual([10n, 20n]);
    expect(spread(0n, [10n, 20n])).toEqual([0n, 0n]);
    expect(spread(5n, [0n, 0n])).toEqual([0n, 0n]);
    expect(spread(5n, [])).toEqual([]);
  });
});

describe('discountUseRowsOf', () => {
  it('writes a row per seller order as promotions recorded it, with one mark per order and use', () => {
    const rows = discountUseRowsOf(
      order(
        [
          use({ key: 'b', amount: 100n, platformShare: 100n, sellers: [part(S2, 100n)] }),
          use({ key: 'a', sellers: [part(S2, 300n), part(S1, 600n)] }),
        ],
        [sellerOrder(), sellerOrder({ sellerOrderId: P2, sellerId: S2, goodsAmount: 5_000n })],
      ),
    );
    expect(rows.map((r) => [r.discountKey, r.partId, r.sellerId, r.amount, r.salesAmount])).toEqual(
      [
        ['a', P1, S1, 600n, 10_000n],
        ['a', P2, S2, 300n, 5_000n],
        ['b', P2, S2, 100n, 5_000n],
      ],
    );
    expect(rows.map((r) => [r.orderMark, r.useMark])).toEqual([
      [1, 1],
      [0, 0],
      [0, 1],
    ]);
  });

  it('fills an older use only where it is certain, else one row of the whole order', () => {
    const two = [sellerOrder(), sellerOrder({ sellerOrderId: P2, sellerId: S2 })];
    // A seller's own promotion is on that seller's order.
    expect(discountUseRowsOf(order([use({ ownerSellerId: S2 })], two))).toMatchObject([
      { partId: P2, sellerOrderId: P2, sellerId: S2, salesAmount: 10_000n },
    ]);
    // An order of one seller has one place to be.
    expect(discountUseRowsOf(order([use()], [sellerOrder()]))).toMatchObject([
      { partId: P1, sellerOrderId: P1, sellerId: S1 },
    ]);
    expect(discountUseRowsOf(order([use()], two))).toMatchObject([
      { partId: ORDER, sellerOrderId: null, sellerId: null, salesAmount: null, amount: 900n },
    ]);
  });

  it('spreads what a refund gave back per payer over the discounts of its seller order', () => {
    const rows = discountUseRowsOf(
      order(
        [
          use({ key: 'a', sellers: [part(S1, 600n)], amount: 600n, platformShare: 600n }),
          use({
            key: 'b',
            sellers: [part(S1, 300n, 500n)],
            amount: 800n,
            platformShare: 300n,
            sellerShare: 500n,
          }),
        ],
        [
          sellerOrder({
            discount: { sellerShare: 500n, platformShare: 900n },
            returned: { sellerShare: 250n, platformShare: 301n },
          }),
        ],
      ),
    );
    expect(rows.map((r) => [r.returnedSellerShare, r.returnedPlatformShare])).toEqual([
      [0n, 201n],
      [250n, 100n],
    ]);
  });

  it('gives back to an unknown discount what the known ones did not take, to the last unit', () => {
    const rows = discountUseRowsOf(
      order(
        [
          use({ key: 'a', sellers: [part(S1, 100n)], amount: 100n, platformShare: 100n }),
          use({ key: 'old', amount: 700n, platformShare: 700n }),
        ],
        [
          sellerOrder({
            discount: { sellerShare: 0n, platformShare: 400n },
            returned: { sellerShare: 0n, platformShare: 400n },
          }),
          sellerOrder({
            sellerOrderId: P2,
            sellerId: S2,
            discount: { sellerShare: 0n, platformShare: 400n },
          }),
        ],
      ),
    );
    expect(rows.map((r) => [r.discountKey, r.sellerId, r.returnedPlatformShare])).toEqual([
      ['a', S1, 100n],
      ['old', null, 300n],
    ]);
  });

  it('never gives a delivery discount or a cancelled one back with a refund', () => {
    const returned = { sellerShare: 0n, platformShare: 900n };
    const at = [sellerOrder({ discount: returned, returned })];
    const delivery = use({ kind: 'free-shipping', key: 'free-shipping:metro', onDelivery: true });
    expect(discountUseRowsOf(order([delivery], at))).toMatchObject([
      { onDelivery: true, returnedPlatformShare: 0n },
    ]);
    expect(discountUseRowsOf(order([use({ released: true })], at))).toMatchObject([
      { released: true, returnedPlatformShare: 0n },
    ]);
  });

  it('refuses facts that do not fit each other', () => {
    const refused = (one: DiscountUseSource) => () =>
      discountUseRowsOf(order([one], [sellerOrder()]));
    expect(refused(use({ sellers: [part(S1, 899n)] }))).toThrow(RangeError);
    expect(refused(use({ sellers: [part(S2, 900n)] }))).toThrow(RangeError);
    expect(refused(use({ ownerSellerId: S2 }))).toThrow(RangeError);
    expect(refused(use({ platformShare: 899n }))).toThrow(RangeError);
  });
});
