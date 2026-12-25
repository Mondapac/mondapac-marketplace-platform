import type { LossBearer } from './refund';

/** Who pays for a discount, in minor units. */
export interface DiscountShares {
  readonly sellerShare: bigint;
  readonly platformShare: bigint;
}

export interface DiscountedLine extends DiscountShares {
  readonly id: string;
  readonly quantity: number;
}

/** The units of a line one succeeded refund gave back, and who bore it. */
export interface ReturnedUnits {
  readonly orderLineId: string;
  readonly quantity: number;
  readonly lossBearer: LossBearer;
}

export const NO_SHARES: DiscountShares = { sellerShare: 0n, platformShare: 0n };

export const addShares = (a: DiscountShares, b: DiscountShares): DiscountShares => ({
  sellerShare: a.sellerShare + b.sellerShare,
  platformShare: a.platformShare + b.platformShare,
});

/**
 * The part of the lines' discount that is no longer a cost: with the units that came back to the
 * seller, the discount on them came back too (the refund rule of Net revenue). A refund the platform
 * bears leaves the sale, and so its discount, as they were. Each share of a line is taken once, over
 * all of its returned units, and rounded down: a line returned whole gives back its whole discount.
 */
export function returnedDiscountOf(
  lines: readonly DiscountedLine[],
  returned: readonly ReturnedUnits[],
): DiscountShares {
  const units = new Map<string, number>();
  for (const one of returned) {
    if (one.lossBearer !== 'seller') continue;
    units.set(one.orderLineId, (units.get(one.orderLineId) ?? 0) + one.quantity);
  }
  return lines.reduce<DiscountShares>((sum, line) => {
    const back = BigInt(Math.min(units.get(line.id) ?? 0, line.quantity));
    if (back === 0n) return sum;
    const quantity = BigInt(line.quantity);
    return addShares(sum, {
      sellerShare: (line.sellerShare * back) / quantity,
      platformShare: (line.platformShare * back) / quantity,
    });
  }, NO_SHARES);
}
