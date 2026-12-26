import { lineCommission } from '../../src/modules/commission-payouts/contracts';
import { commissionShown } from '../../src/modules/tax/domain/line-tax';

// "Try an amount" on the Tax rates page shows the commission of a line. The ledger works out the real
// one in commission-payouts, which tax does not import: this keeps the two equal to the cent, halves
// included (3 at 20 % holds a base of exactly 2.5).

it('shows the commission the ledger would post', () => {
  for (const taxInclusive of [true, false]) {
    for (const taxBps of [0, 500, 1000, 1500, 2000]) {
      for (const rateBps of [0, 333, 1200, 1500]) {
        for (const amount of [0n, 1n, 3n, 10n, 99n, 1005n, 2400n, 123_456_789n]) {
          const { commission } = lineCommission({ amount, taxInclusive, taxBps, rateBps });
          expect(commissionShown({ amount, taxInclusive }, taxBps, rateBps)).toBe(commission);
        }
      }
    }
  }
});
