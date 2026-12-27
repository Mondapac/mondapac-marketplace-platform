// The tax on Mondapac's own commission (ADR-0073 decision 7). Integer minor units; no floats, no rate
// and no method of its own: both are frozen on the order when it is placed.

/**
 * How the tax and the commission stand to each other (law and tax rule `commission-tax`, ADR-0076):
 * `on-top`: added to the commission, so more is taken; `included`: inside the commission, so the same is
 * taken and Mondapac keeps less.
 */
export const COMMISSION_TAX_METHODS = ['on-top', 'included'] as const;
export type CommissionTaxMethod = (typeof COMMISSION_TAX_METHODS)[number];

/** What an order freezes at placement: nothing else decides the tax on its commission afterwards. */
export interface CommissionTaxTerms {
  readonly rateBps: number;
  readonly method: CommissionTaxMethod;
}

export interface TaxedCommission {
  /** The commission without its tax: what the tax is worked out on. */
  readonly commission: bigint;
  readonly tax: bigint;
}

const BPS = 10_000n;

/** `numerator / denominator` rounded half up, for non-negative integers. */
const divideHalfUp = (numerator: bigint, denominator: bigint): bigint =>
  (2n * numerator + denominator) / (2n * denominator);

/**
 * The tax on one commission, rounded half up by itself (the adviser's question 4). `taken` is the
 * commission really taken: what a reward took off is not part of it.
 */
export function commissionTax(terms: CommissionTaxTerms, taken: bigint): TaxedCommission {
  if (taken < 0n) throw new RangeError('commissionTax: the commission is never negative');
  const rate = BigInt(terms.rateBps);
  if (terms.method === 'on-top') {
    return { commission: taken, tax: divideHalfUp(taken * rate, BPS) };
  }
  const tax = divideHalfUp(taken * rate, BPS + rate);
  return { commission: taken - tax, tax };
}
