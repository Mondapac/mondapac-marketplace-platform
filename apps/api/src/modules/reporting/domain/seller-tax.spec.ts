import { Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { TEST_MARKETS } from '../../../../test/support/test-config';
import {
  sellerTaxFactOf,
  sellerTaxGoods,
  sellerTaxRows,
  type SellerTaxDocument,
  type SellerTaxGroup,
  type SellerTaxLine,
} from './seller-tax';

// The seller's tax of one sale or refund (tax section PR 2.1), for both Market fixtures: AU's tax is
// inside the price at 10 %, the synthetic Market's 15 % is added on top; amounts here hold it either
// way.

const id = <T extends string>(n: number) =>
  `0193a000-0000-7000-8000-${String(n).padStart(12, '0')}` as Id<T>;

describe.each(TEST_MARKETS)("a seller's tax in market %s", (code) => {
  const currency = code === 'AU' ? 'AUD' : 'JPY';
  const zone = code === 'AU' ? 'Australia/Brisbane' : 'Asia/Tokyo';
  const taxed: SellerTaxLine =
    code === 'AU'
      ? { goods: { amount: 1100n, tax: 100n }, rateBps: 1000, platformDiscount: 0n }
      : { goods: { amount: 1150n, tax: 150n }, rateBps: 1500, platformDiscount: 0n };
  const free: SellerTaxLine = {
    goods: { amount: 333n, tax: 0n },
    rateBps: 0,
    platformDiscount: 0n,
  };
  const unsaved: SellerTaxLine = {
    goods: { amount: 70n, tax: 0n },
    rateBps: null,
    platformDiscount: 0n,
  };

  const documentOf = (lines: readonly SellerTaxLine[]): SellerTaxDocument => ({
    kind: 'sale',
    sourceId: id(1),
    orderId: id<'Order'>(2),
    sellerOrderId: id<'SellerOrder'>(1),
    sellerId: id<'Seller'>(3),
    currency,
    goods: lines.reduce(
      (sum, { goods }) => ({ amount: sum.amount + goods.amount, tax: sum.tax + goods.tax }),
      { amount: 0n, tax: 0n },
    ),
    // The next day in both zones.
    occurredAt: Temporal.Instant.from('2026-12-05T16:30:00Z'),
  });
  const factOf = (sellerRegistered: boolean | null, lines: readonly SellerTaxLine[]) =>
    sellerTaxFactOf(documentOf(lines), { sellerRegistered, sellerZone: null, lines }, zone);

  it('puts each line in one part by its rate and by why it is 0', () => {
    expect(factOf(true, [taxed, free])).toMatchObject({
      status: 'registered',
      taxRecorded: true,
      sellerZone: zone,
      sellerDay: '2026-12-06',
      taxable: taxed.goods.amount,
      taxFree: 333n,
      unregistered: 0n,
      unrecorded: 0n,
      tax: taxed.goods.tax,
    });
    expect(factOf(false, [free, free])).toMatchObject({
      status: 'not-registered',
      taxable: 0n,
      taxFree: 0n,
      unregistered: 666n,
      tax: 0n,
    });
  });

  it('never reads an unknown registration or a missing tax as an answer', () => {
    // Taxed goods of an unknown seller are taxed goods; goods at 0 are free, not "not registered".
    expect(factOf(null, [taxed, free])).toMatchObject({
      status: 'unknown',
      taxRecorded: true,
      taxable: taxed.goods.amount,
      taxFree: 333n,
      unregistered: 0n,
    });
    for (const registered of [true, false, null]) {
      expect(factOf(registered, [unsaved])).toMatchObject({
        taxRecorded: false,
        taxable: 0n,
        taxFree: 0n,
        unregistered: 0n,
        unrecorded: 70n,
      });
    }
  });

  it('counts what Mondapac paid of a discount as part of what the seller sold', () => {
    // The adviser's example: $33.00 with $8.00 paid by Mondapac is a sale of $33.00 with $3.00 of GST.
    // The synthetic Market: the same price with 15 % of 3300 added on top.
    const paid: SellerTaxLine =
      code === 'AU'
        ? { goods: { amount: 2500n, tax: 300n }, rateBps: 1000, platformDiscount: 800n }
        : { goods: { amount: 2995n, tax: 495n }, rateBps: 1500, platformDiscount: 800n };
    const sold = code === 'AU' ? 3300n : 3795n;
    expect(factOf(true, [paid])).toMatchObject({ taxable: sold, tax: paid.goods.tax });
    const freeOfTax: SellerTaxLine = { ...free, platformDiscount: 67n };
    expect(factOf(true, [freeOfTax])).toMatchObject({ taxFree: 400n, tax: 0n });
    expect(factOf(false, [freeOfTax])).toMatchObject({ unregistered: 400n, tax: 0n });
    expect(() => factOf(true, [{ ...paid, platformDiscount: -1n }])).toThrow(RangeError);
  });

  it('refuses lines that do not add up to the document', () => {
    const source = { sellerRegistered: true, sellerZone: null, lines: [taxed] };
    const { goods } = documentOf([taxed]);
    for (const wrong of [
      { ...goods, amount: goods.amount + 1n },
      { ...goods, tax: goods.tax - 1n },
    ]) {
      expect(() => sellerTaxFactOf({ ...documentOf([taxed]), goods: wrong }, source, zone)).toThrow(
        RangeError,
      );
    }
  });

  it('gives a seller one row per status, and keeps refunds apart from sales', () => {
    const group = (
      seller: number,
      status: SellerTaxGroup['status'],
      kind: SellerTaxGroup['kind'],
      taxable: bigint,
    ): SellerTaxGroup => ({
      sellerId: id<'Seller'>(seller),
      status,
      kind,
      documents: 1,
      withoutTax: 0,
      taxable,
      taxFree: 5n,
      unregistered: 0n,
      unrecorded: 0n,
      tax: taxable / 11n,
    });
    const rows = sellerTaxRows([
      group(2, 'registered', 'refund', 11n),
      group(1, 'unknown', 'sale', 22n),
      group(1, 'registered', 'refund', 33n),
      group(1, 'registered', 'sale', 1100n),
    ]);
    expect(
      rows.map((row) => [
        row.sellerId,
        row.status,
        sellerTaxGoods(row.sales),
        sellerTaxGoods(row.refunds),
      ]),
    ).toEqual([
      [id(1), 'registered', 1105n, 38n],
      [id(1), 'unknown', 27n, 0n],
      // A refund of an earlier period's sale stands alone.
      [id(2), 'registered', 0n, 16n],
    ]);
    expect(rows[2]?.sales.documents).toBe(0);
  });
});
