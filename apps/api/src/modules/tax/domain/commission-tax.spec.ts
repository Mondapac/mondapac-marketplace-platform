import { commissionTax } from './commission-tax';

// The adviser's worked examples (questions 3 and 5) and the rounding of one entry (question 4).
describe('the tax on a commission', () => {
  const at = (rateBps: number, method: 'on-top' | 'included') => (taken: bigint) =>
    commissionTax({ rateBps, method }, taken);

  it('is added to the commission, and the commission stays as it was', () => {
    expect(at(1000, 'on-top')(1650n)).toEqual({ commission: 1650n, tax: 165n });
    // A rewarded seller: the lower commission and its own tax.
    expect(at(1000, 'on-top')(1000n)).toEqual({ commission: 1000n, tax: 100n });
  });

  it('is taken out of the commission, and nothing more is taken from the seller', () => {
    expect(at(1000, 'included')(1650n)).toEqual({ commission: 1500n, tax: 150n });
    for (const taken of [0n, 1n, 5n, 6n, 1649n, 9_999_999_999n]) {
      const { commission, tax } = at(1500, 'included')(taken);
      expect(commission + tax).toBe(taken);
      expect(commission >= 0n && tax >= 0n).toBe(true);
    }
  });

  it('is rounded half up by itself', () => {
    expect([4n, 5n, 14n, 15n].map((taken) => at(1000, 'on-top')(taken).tax)).toEqual([
      0n,
      1n,
      1n,
      2n,
    ]);
    // 5.5 holds 0.5 of tax: 5 rounds down, 6 rounds up.
    expect([5n, 6n].map((taken) => at(1000, 'included')(taken).tax)).toEqual([0n, 1n]);
  });

  it('is nothing at a rate of 0, and refuses a negative commission', () => {
    expect(at(0, 'on-top')(1650n)).toEqual({ commission: 1650n, tax: 0n });
    expect(at(0, 'included')(1650n)).toEqual({ commission: 1650n, tax: 0n });
    expect(() => at(1000, 'on-top')(-1n)).toThrow(RangeError);
  });
});
