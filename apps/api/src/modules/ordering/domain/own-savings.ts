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

/** The delivery of a seller order: its discount, what the buyer paid, and what of that went back. */
export interface SavedDelivery {
  readonly discountMinor: bigint;
  readonly paidMinor: bigint;
  readonly refundedMinor: bigint;
}

/**
 * What the buyer really saved on delivery: the discount, less the part of it that belongs to the
 * delivery refunded, rounded up like {@link savedOnLine}. Free delivery has nothing to refund.
 */
export function savedOnDelivery({
  discountMinor,
  paidMinor,
  refundedMinor,
}: SavedDelivery): bigint {
  if (paidMinor === 0n) return discountMinor;
  const back = refundedMinor > paidMinor ? paidMinor : refundedMinor;
  return discountMinor - (discountMinor * back + paidMinor - 1n) / paidMinor;
}
