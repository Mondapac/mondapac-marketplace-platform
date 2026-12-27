import type { RateTable } from './rate-version';

// The tax of one order line. Amounts are integer minor units; no floats.

/** What is supplied: a seller's goods in a category (null: none), or a delivery Mondapac books. */
export type Supply =
  | {
      readonly kind: 'goods';
      readonly categoryCode: string | null;
      readonly sellerRegistered: boolean | null;
    }
  | { readonly kind: 'platform-delivery' };

export interface TaxableLine {
  /** The line amount in minor units, never negative. */
  readonly amount: bigint;
  /** True when `amount` already contains the tax (AU prices are GST-inclusive). */
  readonly taxInclusive: boolean;
}

export interface LineTax {
  readonly rateBps: number;
  readonly tax: bigint;
  /** Without tax. */
  readonly net: bigint;
  /** With tax: `net + tax`. */
  readonly gross: bigint;
}

/** `numerator / denominator` rounded half up, for non-negative integers. */
const divideHalfUp = (numerator: bigint, denominator: bigint): bigint =>
  (2n * numerator + denominator) / (2n * denominator);

/**
 * The rate of a supply. A seller who is not registered charges no tax, whatever the category
 * (ADR-0073 decision 2.2, an assumption until the tax adviser confirms it). Null, unknown, is taxed
 * as if registered. A delivery Mondapac books has a rate of its own and never follows the seller
 * (decision 5.1). It keeps that rate whatever Mondapac's own status is: the tax adviser answered that
 * it is not zero while Mondapac is not registered, and gave no other method (question 26).
 */
export function supplyRateFor(rates: RateTable, supply: Supply): number {
  if (supply.kind === 'platform-delivery') return rates.deliveryRateBps;
  if (supply.sellerRegistered === false) return 0;
  if (supply.categoryCode === null) return rates.defaultRateBps;
  const rate = rates.categoryRatesBps[supply.categoryCode];
  // Every category of the Market is in the table and callers check the code: never a guess.
  if (rate === undefined) throw new Error('tax.category-without-rate');
  return rate;
}

/**
 * The tax of one line, rounded half up per line. Inclusive: the tax inside the amount
 * (`amount × r / (1 + r)`); exclusive: the tax on top of it (`amount × r`).
 */
export function computeLineTax(line: TaxableLine, rateBps: number): LineTax {
  const rate = BigInt(rateBps);
  if (line.taxInclusive) {
    const tax = divideHalfUp(line.amount * rate, 10_000n + rate);
    return { rateBps, tax, net: line.amount - tax, gross: line.amount };
  }
  const tax = divideHalfUp(line.amount * rate, 10_000n);
  return { rateBps, tax, net: line.amount, gross: line.amount + tax };
}

/**
 * The commission on a line, for "Try an amount" only: on the line without its tax, each step rounded
 * half up. The ledger works out the real one in `commission-payouts`;
 * `test/contracts/tax-try-commission.contract.spec.ts` keeps the two equal.
 */
export function commissionShown(
  line: TaxableLine,
  taxRateBps: number,
  commissionRateBps: number,
): bigint {
  const base = line.taxInclusive
    ? divideHalfUp(line.amount * 10_000n, 10_000n + BigInt(taxRateBps))
    : line.amount;
  return divideHalfUp(base * BigInt(commissionRateBps), 10_000n);
}
