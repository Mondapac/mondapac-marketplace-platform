/** A discounted line of an order, with the units of it that were refunded. */
export interface SavedLine {
  readonly quantity: number;
  readonly discountMinor: bigint;
  readonly refundedUnits: number;
}

/**
 * What the buyer really saved on a line: the discount on the units they kept. The part of the refunded
 * units is rounded up, so a sum of these never says more than was saved.
 */
export function savedOnLine({ quantity, discountMinor, refundedUnits }: SavedLine): bigint {
  const all = BigInt(quantity);
  const back = BigInt(Math.min(refundedUnits, quantity));
  return discountMinor - (discountMinor * back + all - 1n) / all;
}
