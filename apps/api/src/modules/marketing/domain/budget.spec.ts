import { budgetLevelOf, countSpend, levelRises } from './budget';

describe('the budget level of a campaign', () => {
  it.each([
    [0n, 1000n, 'OK'],
    [799n, 1000n, 'OK'],
    [800n, 1000n, 'NEAR'],
    [999n, 1000n, 'NEAR'],
    [1000n, 1000n, 'USED_UP'],
    [5000n, 1000n, 'USED_UP'],
    // No rounding: 80% of 7 is 5.6.
    [5n, 7n, 'OK'],
    [6n, 7n, 'NEAR'],
    [9_999_999n, null, 'OK'],
  ] as const)('of %s spent from %s is %s', (spent, budget, level) => {
    expect(budgetLevelOf(spent, budget)).toBe(level);
  });

  it('rises only upwards', () => {
    expect(levelRises('OK', 'NEAR')).toBe(true);
    expect(levelRises('OK', 'USED_UP')).toBe(true);
    expect(levelRises('NEAR', 'NEAR')).toBe(false);
    expect(levelRises('USED_UP', 'OK')).toBe(false);
  });
});

describe('what a campaign counts of a promotion', () => {
  it('starts at its first reading, then grows with it', () => {
    const first = countSpend({ fromMinor: null, spentMinor: 0n }, 700n);
    expect(first).toEqual({ fromMinor: 700n, spentMinor: 0n });
    expect(countSpend(first, 950n)).toEqual({ fromMinor: 700n, spentMinor: 250n });
  });

  it('follows a refund down, never below nothing', () => {
    expect(countSpend({ fromMinor: 700n, spentMinor: 250n }, 800n).spentMinor).toBe(100n);
    expect(countSpend({ fromMinor: 700n, spentMinor: 250n }, 600n).spentMinor).toBe(0n);
  });
});
