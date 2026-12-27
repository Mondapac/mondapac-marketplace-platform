// The order's discounts as ordering keeps them (promotions package T2). Promotions prices them;
// ordering freezes them on the lines and seller orders, charges the net amounts, gives the seller
// ledger the line net of the seller's share and refunds no more than the buyer paid.

/** One line's discount and who funds it (minor units). */
export interface LineDiscount {
  readonly amount: bigint;
  readonly sellerShare: bigint;
  readonly platformShare: bigint;
}

export const NO_DISCOUNT: LineDiscount = { amount: 0n, sellerShare: 0n, platformShare: 0n };

/** What the seller is paid for a line before commission: the line less the seller's share. */
export const ledgerLineAmount = (line: {
  readonly lineAmount: bigint;
  readonly discountSellerShare: bigint;
}): bigint => line.lineAmount - line.discountSellerShare;

/** Whether a discount that the platform pays lowers the seller's taxable amount (ADR-0073, addendum). */
export const PLATFORM_DISCOUNT_TAX = ['does-not-reduce', 'reduces'] as const;
export type PlatformDiscountTax = (typeof PLATFORM_DISCOUNT_TAX)[number];

/**
 * The amount a line's tax is worked out on: the line less the seller's share of its discount, and
 * less the platform's share only where the Market's rule says that it reduces the seller's sale.
 */
export const taxableLineAmount = (
  line: {
    readonly lineAmount: bigint;
    readonly discountSellerShare: bigint;
    readonly discountPlatformShare: bigint;
  },
  rule: PlatformDiscountTax,
): bigint => ledgerLineAmount(line) - (rule === 'reduces' ? line.discountPlatformShare : 0n);

/**
 * The goods the buyer paid for `units` of a line, after `before` units already refunded: the
 * line's net amount (after its discount) spread over its units, floored, so the last unit takes
 * the rounding remainder and all units together give back exactly the net amount.
 */
export function netGoodsOf(
  line: { readonly lineAmount: bigint; readonly discountAmount: bigint; readonly quantity: number },
  before: number,
  units: number,
): bigint {
  const net = line.lineAmount - line.discountAmount;
  const quantity = BigInt(line.quantity);
  const upTo = (count: number) => (net * BigInt(count)) / quantity;
  return upTo(before + units) - upTo(before);
}

/**
 * The platform's share of the discount on `units` of a line, after `before` units already refunded.
 * The share itself is spread, never the difference of two spreads: that can be -1 on a middle unit.
 */
export const platformShareOf = (
  line: { readonly discountPlatformShare: bigint; readonly quantity: number },
  before: number,
  units: number,
): bigint =>
  netGoodsOf(
    { lineAmount: line.discountPlatformShare, discountAmount: 0n, quantity: line.quantity },
    before,
    units,
  );
