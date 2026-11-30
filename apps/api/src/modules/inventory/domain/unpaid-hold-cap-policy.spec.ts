import { availabilityOf } from './stock';
import { UnpaidHoldCapPolicy } from './unpaid-hold-cap-policy';

// Fixtures: AU (share 50 %, threshold 10) and ZZ (share 40 %, threshold 3).
describe.each([
  ['AU', { sharePercent: 50, threshold: 10 }],
  ['ZZ', { sharePercent: 40, threshold: 3 }],
] as const)('UnpaidHoldCapPolicy in market %s', (_code, market) => {
  const allows = (input: {
    sellable: number;
    unpaidBase: number;
    countedUnpaid: number;
    requested: number;
  }) =>
    UnpaidHoldCapPolicy.allows({
      availability: availabilityOf(input.sellable, market.threshold),
      unpaidBase: input.unpaidBase,
      countedUnpaid: input.countedUnpaid,
      requested: input.requested,
      sharePercent: market.sharePercent,
    });
  const limit = (base: number) => UnpaidHoldCapPolicy.limitOf(base, market.sharePercent);

  it('is the share of the unpaid base, rounded up', () => {
    expect(limit(1)).toBe(1);
    expect(limit(market.threshold)).toBe(Math.ceil((market.threshold * market.sharePercent) / 100));
    expect(limit(0)).toBe(0);
    expect(limit(-3)).toBe(0);
  });

  it('never applies while the status is in-stock or out', () => {
    const base = market.threshold + 20;
    expect(
      allows({
        sellable: market.threshold + 1,
        unpaidBase: base,
        countedUnpaid: base,
        requested: 5,
      }),
    ).toBe(true);
    expect(allows({ sellable: 0, unpaidBase: 4, countedUnpaid: 4, requested: 1 })).toBe(true);
  });

  it('lets the last unit be held when nothing else is unpaid', () => {
    expect(allows({ sellable: 1, unpaidBase: 1, countedUnpaid: 0, requested: 1 })).toBe(true);
  });

  it('refuses a line that takes the unpaid holds above the share while low', () => {
    const base = market.threshold;
    const top = limit(base);
    expect(
      allows({ sellable: base - top + 1, unpaidBase: base, countedUnpaid: top - 1, requested: 1 }),
    ).toBe(true);
    expect(
      allows({ sellable: base - top, unpaidBase: base, countedUnpaid: top, requested: 1 }),
    ).toBe(false);
    expect(allows({ sellable: base, unpaidBase: base, countedUnpaid: 1, requested: top })).toBe(
      false,
    );
  });

  it('leaves a lone buyer to the per-customer cap when no other unpaid hold counts', () => {
    const base = market.threshold;
    expect(allows({ sellable: base, unpaidBase: base, countedUnpaid: 0, requested: base })).toBe(
      true,
    );
  });

  it('frees room as soon as a hold leaves the counting window, though it still holds stock', () => {
    // Every unit is held but none in the window: the next buyer may hold up to the share.
    const base = market.threshold;
    expect(allows({ sellable: 1, unpaidBase: base, countedUnpaid: 0, requested: 1 })).toBe(true);
  });
});
