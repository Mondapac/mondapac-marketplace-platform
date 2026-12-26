import { computeLineTax, supplyRateFor } from './line-tax';
import type { RateTable } from './rate-version';

const inclusive = (amount: bigint) => ({ amount, taxInclusive: true });
const exclusive = (amount: bigint) => ({ amount, taxInclusive: false });

describe('computeLineTax', () => {
  it('takes the tax out of an inclusive amount, rounding half up (AU worked examples)', () => {
    // $11.00 -> $1.00; $10.05 -> 0.9136 -> $0.91; $10.10 -> 0.9182 -> $0.92.
    expect(computeLineTax(inclusive(1100n), 1000)).toEqual({
      rateBps: 1000,
      tax: 100n,
      net: 1000n,
      gross: 1100n,
    });
    expect(computeLineTax(inclusive(1005n), 1000).tax).toBe(91n);
    expect(computeLineTax(inclusive(1010n), 1000).tax).toBe(92n);
  });

  it('adds the tax on top of an exclusive amount, rounding an exact half up', () => {
    // 10 at 15 % = 1.5 -> 2; 10 at 5 % = 0.5 -> 1 (the half-unit cases of the tax design 4.3).
    expect(computeLineTax(exclusive(10n), 1500)).toEqual({
      rateBps: 1500,
      tax: 2n,
      net: 10n,
      gross: 12n,
    });
    expect(computeLineTax(exclusive(10n), 500).tax).toBe(1n);
  });

  it('gives no tax at rate 0 and for a zero amount', () => {
    expect(computeLineTax(inclusive(999n), 0)).toEqual({
      rateBps: 0,
      tax: 0n,
      net: 999n,
      gross: 999n,
    });
    expect(computeLineTax(exclusive(0n), 1000).tax).toBe(0n);
  });

  it('keeps net + tax = gross for every amount, with no float drift on large amounts', () => {
    for (const amount of [1n, 7n, 99n, 12_345n, 2n ** 53n - 1n]) {
      for (const taxInclusive of [true, false]) {
        const line = computeLineTax({ amount, taxInclusive }, 1000);
        expect(line.net + line.tax).toBe(line.gross);
        expect(line.tax >= 0n && line.net >= 0n).toBe(true);
      }
    }
  });
});

describe('supplyRateFor', () => {
  const rates: RateTable = {
    categoryRatesBps: { taxable: 1500, gst_free: 0 },
    deliveryRateBps: 700,
    commissionRateBps: 800,
    defaultRateBps: 900,
  };
  const goods = (categoryCode: string | null, sellerRegistered: boolean | null) =>
    supplyRateFor(rates, { kind: 'goods', categoryCode, sellerRegistered });

  it('takes the rate of the category, the default for none and the delivery rate for a delivery', () => {
    expect([goods('taxable', true), goods('gst_free', true), goods(null, true)]).toEqual([
      1500, 0, 900,
    ]);
    expect(supplyRateFor(rates, { kind: 'platform-delivery' })).toBe(700);
  });

  it('takes no tax from an unregistered seller, and treats unknown as registered', () => {
    expect(['taxable', 'gst_free', null].map((code) => goods(code, false))).toEqual([0, 0, 0]);
    expect(goods('taxable', null)).toBe(goods('taxable', true));
  });

  it('never guesses the rate of a category it does not hold', () => {
    expect(() => goods('alcohol', true)).toThrow('tax.category-without-rate');
  });
});
