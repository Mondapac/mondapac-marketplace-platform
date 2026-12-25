import { money } from '@mondapac/shared-kernel';
import { splitCredit, usableCredit } from './store-credit';

describe('usableCredit', () => {
  it.each([
    ['nothing to spend', 0n, 1000n, 0n],
    ['a balance below zero', -5n, 1000n, 0n],
    ['less than the total', 400n, 1000n, 400n],
    ['the card pays exactly the minimum', 950n, 1000n, 950n],
    ['the rest would be under the minimum', 951n, 1000n, 950n],
    ['one unit short of the total', 999n, 1000n, 950n],
    ['the whole total', 1000n, 1000n, 1000n],
    ['more than the total', 5000n, 1000n, 1000n],
    ['a small order it cannot cover', 30n, 40n, 0n],
    ['an order of exactly the minimum it cannot cover', 30n, 50n, 0n],
    ['a small order it covers', 40n, 40n, 40n],
    ['a free order', 500n, 0n, 0n],
  ])('%s', (_name, available, total, expected) => {
    expect(usableCredit(available, total, 50n)).toBe(expected);
  });
});

describe('splitCredit', () => {
  // Two currencies, as the two Market fixtures have.
  it.each(['AUD', 'JPY'])('follows each share of the total and loses nothing (%s)', (currency) => {
    expect(splitCredit(money(1000n, currency), [3000n, 1000n])).toEqual([750n, 250n]);
    expect(splitCredit(money(100n, currency), [100n, 100n, 100n])).toEqual([34n, 33n, 33n]);
    expect(splitCredit(money(0n, currency), [100n, 100n])).toEqual([0n, 0n]);
  });

  it('gives a free seller order nothing and pays every one in full at the whole total', () => {
    expect(splitCredit(money(70n, 'AUD'), [0n, 100n])).toEqual([0n, 70n]);
    expect(splitCredit(money(107n, 'AUD'), [7n, 0n, 100n])).toEqual([7n, 0n, 100n]);
  });

  it('never goes above a seller order total, for every credit up to the order total', () => {
    const totals = [1n, 7n, 0n, 13n, 29n];
    for (let credit = 0n; credit <= 50n; credit += 1n) {
      const parts = splitCredit(money(credit, 'AUD'), totals);
      expect(parts.reduce((sum, part) => sum + part, 0n)).toBe(credit);
      parts.forEach((part, index) => {
        expect(part >= 0n && part <= totals[index]!).toBe(true);
      });
    }
  });

  it('refuses a credit outside the order total', () => {
    expect(() => splitCredit(money(101n, 'AUD'), [100n])).toThrow(RangeError);
    expect(() => splitCredit(money(-1n, 'AUD'), [100n])).toThrow(RangeError);
    expect(() => splitCredit(money(1n, 'AUD'), [])).toThrow(RangeError);
  });
});
