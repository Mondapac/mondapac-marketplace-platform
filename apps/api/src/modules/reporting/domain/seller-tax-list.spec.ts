import type { Id } from '@mondapac/shared-kernel';
import { parseMarketDay } from './facts';
import type { SellerTaxRow, SellerTaxStatus, SellerTaxTotals } from './seller-tax';
import {
  SELLER_TAX_HEADER,
  sellerTaxCells,
  sellerTaxFigures,
  sellerTaxList,
  type SellerTaxFilter,
  type SellerTaxSort,
} from './seller-tax-list';

const NONE: SellerTaxTotals = {
  ...{ documents: 0, withoutTax: 0, taxable: 0n, taxFree: 0n, unregistered: 0n, unrecorded: 0n },
  tax: 0n,
};
const row = (
  seller: string,
  status: SellerTaxStatus,
  sales: Partial<SellerTaxTotals>,
  refunds: Partial<SellerTaxTotals> = {},
): SellerTaxRow => ({
  ...{ sellerId: seller as Id<'Seller'>, status },
  ...{ sales: { ...NONE, ...sales }, refunds: { ...NONE, ...refunds } },
});
const A = row(
  'a',
  'registered',
  { documents: 3, taxable: 1_100n, taxFree: 400n, tax: 100n },
  { documents: 1, taxable: 220n, tax: 20n },
);
const B = row('b', 'not-registered', { documents: 1, unregistered: 5_000n });
const C = row('c', 'unknown', { documents: 2, withoutTax: 2, unrecorded: 900n });
const A2 = row('a', 'not-registered', { documents: 1, unregistered: 10n });
const ROWS = [A, A2, B, C];
const NAMES = new Map([
  ['a', 'Noor Meats'],
  ['b', 'amber Bakery'],
]);
const ids = (
  filter: Partial<SellerTaxFilter> = {},
  sort: SellerTaxSort = 'sales',
  direction: 'asc' | 'desc' = 'desc',
) =>
  sellerTaxList(ROWS, NAMES, { view: 'all', q: null, taxRecord: null, ...filter }, sort, direction)
    .map(({ id }) => id)
    .join(' ');

describe('the sellers` tax', () => {
  it('adds a row up, refunds beside sales', () => {
    expect(sellerTaxFigures([A])).toMatchObject({
      ...{ sales: 1_500n, tax: 100n, refunds: 220n, refundedTax: 20n, netTax: 80n },
      ...{ documents: 4, withoutTax: 0, known: 'complete' },
    });
  });

  it('never reads a missing tax as 0', () => {
    expect(sellerTaxFigures([C]).known).toBe('unknown');
    expect(sellerTaxFigures([A, C]).known).toBe('partial');
    expect(sellerTaxFigures([B]).known).toBe('not-registered');
    expect(sellerTaxFigures([A, B]).known).toBe('complete');
    expect(sellerTaxFigures([]).known).toBe('complete');
    // Taxed while not registered: shown, whatever the status says.
    const odd = row('d', 'not-registered', { documents: 1, taxable: 11n, tax: 1n });
    expect(sellerTaxFigures([odd]).known).toBe('complete');
  });

  it('keeps the rows of a view, a search and a filter', () => {
    expect(ids()).toBe('b:not-registered a:registered c:unknown a:not-registered');
    expect(ids({ view: 'not-registered' })).toBe('b:not-registered a:not-registered');
    expect(ids({ q: 'MEAT' })).toBe('a:registered a:not-registered');
    expect(ids({ taxRecord: 'missing' })).toBe('c:unknown');
    expect(ids({ taxRecord: 'complete', view: 'unknown' })).toBe('');
  });

  it('sorts, with a store without a name last either way', () => {
    expect(ids({}, 'name', 'asc')).toBe('b:not-registered a:not-registered a:registered c:unknown');
    expect(ids({}, 'name', 'desc').endsWith('c:unknown')).toBe(true);
    expect(ids({}, 'net').startsWith('a:registered')).toBe(true);
    expect(ids({}, 'refunds').startsWith('a:registered')).toBe(true);
    expect(ids({}, 'tax', 'asc').endsWith('a:registered')).toBe(true);
  });

  it('leaves the tax cells of an unknown or not registered row empty in the file', () => {
    const range = { from: parseMarketDay('2026-10-01'), to: parseMarketDay('2026-12-27') };
    const cells = (one: SellerTaxRow) => {
      const [listed] = sellerTaxList(
        [one],
        NAMES,
        { view: 'all', q: null, taxRecord: null },
        'sales',
        'desc',
      );
      return sellerTaxCells(listed!, range, 'XTS');
    };
    expect(cells(C)).toHaveLength(SELLER_TAX_HEADER.length);
    expect(cells(C).slice(-6)).toEqual(['', 0, '', '', 2, 2]);
    // `B` was not registered: it owes none, which is not a tax of 0.
    expect([-6, -4, -3].map((at) => cells(B).at(at))).toEqual(['', '', '']);
    expect(cells(A).slice(1, 6)).toEqual([
      ...['Noor Meats', 'registered', range.from, range.to, 'XTS'],
    ]);
    expect(cells(A).slice(-6)).toEqual([100, 220, 20, 80, 4, 0]);
  });
});
