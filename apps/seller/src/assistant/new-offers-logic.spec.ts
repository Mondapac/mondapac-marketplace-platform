import { describe, expect, it } from 'vitest';
import { newOfferRows, notOnPlatformRows, ownProductsCsv, prefillOf } from './new-offers-logic.ts';
import { PREFILL_LIFETIME_MS, prefillDrafts, readPrefill } from '../catalog/quick-entry-prefill.ts';
import { csvCell } from '@mondapac/platform-import';
import type { ResultRow } from './price-list-logic.ts';

const product = (id: string, alreadySelling = false) => ({
  productId: id,
  productCode: `P-${id}`,
  name: id === 'nameless' ? null : `Product ${id}`,
  brandName: null,
  categoryName: null,
  alreadySelling,
});
const row = (line: number, match: ResultRow['match'], patch: Partial<ResultRow> = {}) =>
  ({
    line,
    barcode: null,
    sku: null,
    name: `Item ${line}`,
    size: null,
    brand: null,
    priceMinor: '700',
    stock: 9,
    match,
    current: null,
    ...patch,
  }) satisfies ResultRow;

const O1 = '0190a000-0000-7000-8000-0000000000e1';

describe('the rows that become draft Offers', () => {
  const rows = [
    row(2, { status: 'matched', by: 'barcode', product: product('a') }),
    row(3, { status: 'likely', product: product('b') }),
    // The same product twice: one Offer, from the first line.
    row(4, { status: 'matched', by: 'barcode', product: product('a') }),
    row(5, { status: 'pick-one', candidates: [product('c')] }),
    row(6, { status: 'matched', by: 'barcode', product: product('d', true) }),
    row(7, { status: 'matched', by: 'barcode', product: product('nameless') }),
  ];

  it('takes every matched row and only the likely rows the seller confirmed', () => {
    expect(newOfferRows(rows, new Set()).map((item) => item.line)).toEqual([2, 7]);
    expect(newOfferRows(rows, new Set([3])).map((item) => item.productId)).toEqual([
      'a',
      'b',
      'nameless',
    ]);
    expect(newOfferRows(rows, new Set())[1]?.name).toBe('P-nameless');
  });
});

describe('the hand-over to the quick entry table', () => {
  const now = 1_000_000_000_000;
  const stored = (patch: Record<string, unknown> = {}) =>
    JSON.stringify({
      ...prefillOf(
        [
          {
            offerId: O1,
            row: {
              line: 2,
              productId: 'a',
              productCode: 'P-a',
              name: 'A',
              priceMinor: '1990',
              stock: 40,
            },
          },
        ],
        'AUD',
        now,
      ),
      ...patch,
    });

  it('reads back what was stored, within its lifetime', () => {
    expect(readPrefill(stored(), 'AUD', now + 1000)?.offers[O1]).toEqual({
      priceMinor: '1990',
      stock: 40,
    });
    expect(readPrefill(stored(), 'AUD', now + PREFILL_LIFETIME_MS + 1)).toBeNull();
    expect(readPrefill('not json', 'AUD', now)).toBeNull();
    expect(readPrefill(null, 'AUD', now)).toBeNull();
  });

  it('drops a price of another currency (the synthetic Market), keeping the stock', () => {
    expect(readPrefill(stored(), 'JPY', now)?.offers[O1]).toEqual({ priceMinor: null, stock: 40 });
    expect(readPrefill(stored(), null, now)?.offers[O1]?.priceMinor).toBeNull();
  });

  it('checks each value as data', () => {
    const bad = stored({
      offers: { [O1]: { priceMinor: '-5', stock: 1.5 }, 'not-an-id': { priceMinor: '1' } },
    });
    expect(readPrefill(bad, 'AUD', now)?.offers).toEqual({
      [O1]: { priceMinor: null, stock: null },
    });
  });

  it('types values only into a one-size draft whose fields are empty', () => {
    const prefill = readPrefill(stored(), 'AUD', now)!;
    const groups = (hasPrice: boolean, sizes = 1) => [
      {
        offerId: O1,
        rows: Array.from({ length: sizes }, (_, index) => ({
          variantId: `v${index}`,
          retired: false,
          hasPrice,
          hasStock: false,
        })),
      },
    ];
    const options = { price: true, stockSourceId: 's1', priceText: (m: string) => `t${m}` };
    expect(prefillDrafts(prefill, groups(false), options)).toEqual({
      prices: { v0: 't1990' },
      stocks: { 'v0:s1': '40' },
    });
    expect(prefillDrafts(prefill, groups(true), options).prices).toEqual({});
    expect(prefillDrafts(prefill, groups(false, 2), options)).toEqual({ prices: {}, stocks: {} });
    expect(
      prefillDrafts(prefill, groups(false), { ...options, price: false, stockSourceId: null }),
    ).toEqual({ prices: {}, stocks: {} });
  });
});

describe("the seller's own product import file", () => {
  it('never lets a cell run as a formula and quotes what CSV needs', () => {
    expect(csvCell('=SUM(A1)')).toBe("'=SUM(A1)");
    expect(csvCell('+61')).toBe("'+61");
    expect(csvCell('@x')).toBe("'@x");
    expect(csvCell('a,"b"')).toBe('"a,""b"""');
    expect(csvCell('Rice')).toBe('Rice');
    // The platform's guard: a formula after leading spaces, and the fullwidth signs.
    expect(csvCell(' =HYPERLINK("x")')).toBe(`"' =HYPERLINK(""x"")"`);
    expect(csvCell('＝1+1')).toBe("'＝1+1");
  });

  it("fills the template's own columns from the rows not on Mondapac", () => {
    const rows = [
      row(2, { status: 'not-on-platform' }, { sku: 'S1', size: '5 kg', brand: 'B', barcode: '93' }),
      row(3, { status: 'matched', by: 'sku', product: product('a') }),
    ];
    const template = {
      mode: 'my-products' as const,
      columns: [
        { key: 'sku', header: 'Seller SKU', required: true },
        { key: 'title', header: 'Title', required: true },
        { key: 'category', header: 'Main category', required: true },
        { key: 'brand', header: 'Brand', required: false },
        { key: 'gtin', header: 'Barcode (GTIN)', required: false },
      ],
      filename: 'f.csv',
      csv: '',
      xlsxFilename: 'f.xlsx',
      xlsx: '',
    };
    expect(ownProductsCsv(template, notOnPlatformRows(rows))).toBe(
      'Seller SKU,Title,Main category,Brand,Barcode (GTIN)\r\nS1,Item 2 5 kg,,B,93\r\n',
    );
  });
});
