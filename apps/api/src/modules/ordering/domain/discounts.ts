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

/**
 * What the seller is paid for a line before commission: the line less the seller's share. It is also
 * the amount the line's tax is worked out on: a discount the platform pays does not lower what the
 * seller is paid for its goods, so it does not lower the seller's taxable amount (ADR-0073, addendum
 * of 26 Dec 2026).
 */
export const ledgerLineAmount = (line: {
  readonly lineAmount: bigint;
  readonly discountSellerShare: bigint;
}): bigint => line.lineAmount - line.discountSellerShare;

/**
 * The platform's share of the discount on `units` of a line, after `before` units already refunded:
 * what the seller was paid for them less what the buyer paid, both spread as {@link netGoodsOf}
 * spreads them, so all units together give exactly the share.
 */
export function platformShareOf(
  line: {
    readonly lineAmount: bigint;
    readonly discountAmount: bigint;
    readonly discountSellerShare: bigint;
    readonly quantity: number;
  },
  before: number,
  units: number,
): bigint {
  const paidToSeller = netGoodsOf(
    { ...line, discountAmount: line.discountSellerShare },
    before,
    units,
  );
  return paidToSeller - netGoodsOf(line, before, units);
}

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
