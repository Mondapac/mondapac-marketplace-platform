import { allocateMoney, type Money } from '@mondapac/shared-kernel';

/**
 * The store credit an order of `total` may use, in minor units: all of it up to the total. A card
 * charge below `minimumCard` is refused by the payment provider, so when the card must pay a rest
 * the credit is lowered until the rest reaches that minimum. Zero when that leaves nothing.
 */
export function usableCredit(available: bigint, total: bigint, minimumCard: bigint): bigint {
  if (available <= 0n || total <= 0n) return 0n;
  if (available >= total) return total;
  const most = total - minimumCard;
  if (most <= 0n) return 0n;
  return available < most ? available : most;
}

/**
 * Each seller order's part of the order's store credit, by its share of the total (largest
 * remainder, a tie to the earlier seller order). The parts add up to `credit` and none is above
 * its seller order's total. `credit` must be between zero and the sum of the totals.
 */
export function splitCredit(credit: Money, sellerTotals: readonly bigint[]): readonly bigint[] {
  const total = sellerTotals.reduce((sum, amount) => sum + amount, 0n);
  if (credit.amount < 0n || credit.amount > total) {
    throw new RangeError('The store credit must be between zero and the order total');
  }
  if (credit.amount === 0n) return sellerTotals.map(() => 0n);
  return allocateMoney(credit, sellerTotals).map((part) => part.amount);
}
