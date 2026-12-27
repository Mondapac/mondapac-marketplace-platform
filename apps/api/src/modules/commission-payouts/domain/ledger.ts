import type { Id, Money, Temporal } from '@mondapac/shared-kernel';

// The seller ledger (Phase 5 package 5, reversals in package 6a): insert-only money rows, one per
// fact, never changed or deleted. A seller's balance is the sum of its credits less its debits and
// may be negative (a refund after the money was counted). Stripe fees are the platform's (Q8) and
// never appear here; payouts add their own kinds.

/**
 * `sale`: the goods of an order line (credit). `shipping`: the seller order's delivery
 * fee where it is the seller's money (credit); none when the platform's carrier delivers.
 * `commission`: the platform's commission on an order line (debit).
 *
 * Reversals after an admin refund, in the same basis as the row they reverse: `refund-sale` and
 * `refund-shipping` (debits), `refund-commission` (credit: the platform gives the commission on the
 * refunded part back). `dispute-debit` (debit) and `dispute-reinstate` (credit) are reserved for
 * the disputes package: the database allows them, nothing writes them yet.
 *
 * `cashback-seller` (debit, customers phase 4c): the cashback a seller funds for its exclusive
 * customer, credited to the customer's wallet when the seller order was delivered; its source is
 * the promotions credit.
 *
 * `commission-tax` (debit) is the tax on the platform's own commission, added on top of it, and
 * `refund-commission-tax` (credit) what a refund gives back of it (ADR-0073 decision 7): at most
 * one row per commission row, with the tax rate and the commission it applies to. Read everywhere,
 * written nowhere yet ({@link READ_ONLY_KINDS}).
 *
 * `seller-points` (debit, ADR-0078) is what a seller pays the platform for the extra points it gave a
 * buyer, once they are final; `seller-points-tax` (debit) the tax on top of it, with the tax rate and
 * the charge it applies to. `refund-seller-points` and `refund-seller-points-tax` (credits) are what a
 * later refund gives back of them. Their source is the charge of the points program.
 */
export type LedgerKind =
  | 'sale'
  | 'shipping'
  | 'commission'
  | 'refund-sale'
  | 'refund-shipping'
  | 'refund-commission'
  | 'dispute-debit'
  | 'dispute-reinstate'
  | 'cashback-seller'
  | 'refund-cashback-seller'
  | 'commission-tax'
  | 'refund-commission-tax'
  | 'seller-points'
  | 'seller-points-tax'
  | 'refund-seller-points'
  | 'refund-seller-points-tax';

export const LEDGER_KINDS: readonly LedgerKind[] = [
  'sale',
  'shipping',
  'commission',
  'refund-sale',
  'refund-shipping',
  'refund-commission',
  'dispute-debit',
  'dispute-reinstate',
  'cashback-seller',
  'refund-cashback-seller',
  'commission-tax',
  'refund-commission-tax',
  'seller-points',
  'seller-points-tax',
  'refund-seller-points',
  'refund-seller-points-tax',
];

/**
 * The kinds the ledger reads but nothing may write yet (ADR-0073 decision 11): the tax on the
 * commission waits for the tax adviser's answer. The slice that writes them empties this list.
 */
export const READ_ONLY_KINDS: readonly LedgerKind[] = ['commission-tax', 'refund-commission-tax'];

/** Refuses a row of a {@link READ_ONLY_KINDS} kind before anything is written (a programming error). */
export function assertWritable(entries: readonly Pick<LedgerEntry, 'kind'>[]): void {
  const refused = entries.find((entry) => READ_ONLY_KINDS.includes(entry.kind));
  if (refused !== undefined) {
    throw new RangeError(`commission-payouts: nothing writes a ${refused.kind} row yet (ADR-0073)`);
  }
}

/** The kinds written when a seller order is paid; they carry no source id. */
export const ORIGINAL_KINDS: readonly LedgerKind[] = [
  'sale',
  'shipping',
  'commission',
  'commission-tax',
];

const DEBITS: ReadonlySet<LedgerKind> = new Set([
  'commission',
  'refund-sale',
  'refund-shipping',
  'dispute-debit',
  'cashback-seller',
  'commission-tax',
  'seller-points',
  'seller-points-tax',
]);

/** Credits add to the seller's balance, debits take from it. */
export const isCredit = (kind: LedgerKind): boolean => !DEBITS.has(kind);

export interface LedgerEntry {
  readonly id: Id<'LedgerEntry'>;
  readonly sellerId: Id<'Seller'>;
  readonly orderId: Id<'Order'>;
  readonly sellerOrderId: Id<'SellerOrder'>;
  /** The order line; null for `shipping`, `refund-shipping` and the dispute kinds. */
  readonly orderLineId: Id<'OrderLine'> | null;
  readonly kind: LedgerKind;
  /** Never negative; the kind says whether it is a credit or a debit. */
  readonly amount: Money;
  /**
   * The commission kinds: the frozen commission rate and the goods it applies to. The
   * commission tax kinds: the tax rate and the commission it applies to; the points tax kinds: the
   * tax rate and the charge. Null on every other kind.
   */
  readonly rateBps: number | null;
  readonly baseAmount: bigint | null;
  /**
   * `commission` and `refund-commission` of a line lowered for the buyer's exclusive seller only:
   * the rate it would have carried and the commission not taken (a reversal: the part given back).
   * Absent means null.
   */
  readonly standardRateBps?: number | null;
  readonly savedAmount?: bigint | null;
  /**
   * `commission` and `refund-commission` only: the part of the commission a reward took off, so
   * `amount` is what is really taken (a reversal: the part that went back to the reward). Absent
   * means null.
   */
  readonly rewardAmount?: bigint | null;
  /**
   * The refund (or dispute) a reversal comes from, or the promotions credit of a seller's
   * cashback, or the charge of a seller's extra points; null for {@link ORIGINAL_KINDS}.
   */
  readonly sourceId:
    | Id<'Refund'>
    | Id<'Dispute'>
    | Id<'PromotionCredit'>
    | Id<'CreditClawback'>
    | Id<'LoyaltyShopCharge'>
    | null;
  /** When the fact happened (the payment confirmed the order; for a reversal, the refund settled). */
  readonly occurredAt: Temporal.Instant;
  readonly recordedAt: Temporal.Instant;
}

/** What one seller holds in the ledger, in one currency. */
export interface LedgerTotals {
  readonly sales: bigint;
  readonly shipping: bigint;
  readonly commission: bigint;
  /** Sale goods given back by refunds. */
  readonly refundedSales: bigint;
  /** Shipping fees given back by refunds. */
  readonly refundedShipping: bigint;
  /** Commission given back to the seller on refunded goods (a credit). */
  readonly refundedCommission: bigint;
  readonly disputeDebits: bigint;
  readonly disputeReinstated: bigint;
  /** Cashback the seller funded for its exclusive customers (a debit). */
  readonly sellerCashback: bigint;
  /** Tax on the commission (a debit). Not the platform's income. */
  readonly commissionTax: bigint;
  /** Tax on the commission given back to the seller on refunded goods (a credit). */
  readonly refundedCommissionTax: bigint;
  /** What the seller paid for its extra points, less what refunds gave back (a debit). */
  readonly sellerPoints: bigint;
  /** The tax on it, less what refunds gave back (a debit). Not the platform's income. */
  readonly sellerPointsTax: bigint;
  /**
   * sales + shipping − commission − refunded sales − refunded shipping + refunded commission −
   * dispute debits + dispute reinstated − seller cashback − commission tax + refunded commission
   * tax − seller points − seller points tax. May be negative.
   */
  readonly balance: bigint;
}

export function totalsOf(sums: Readonly<Partial<Record<LedgerKind, bigint>>>): LedgerTotals {
  const sales = sums.sale ?? 0n;
  const shipping = sums.shipping ?? 0n;
  const commission = sums.commission ?? 0n;
  const refundedSales = sums['refund-sale'] ?? 0n;
  const refundedShipping = sums['refund-shipping'] ?? 0n;
  const refundedCommission = sums['refund-commission'] ?? 0n;
  const disputeDebits = sums['dispute-debit'] ?? 0n;
  const disputeReinstated = sums['dispute-reinstate'] ?? 0n;
  // Net of what refunds took back from the customer and returned to the seller (phase 4c-2).
  const sellerCashback = (sums['cashback-seller'] ?? 0n) - (sums['refund-cashback-seller'] ?? 0n);
  const commissionTax = sums['commission-tax'] ?? 0n;
  const refundedCommissionTax = sums['refund-commission-tax'] ?? 0n;
  const sellerPoints = (sums['seller-points'] ?? 0n) - (sums['refund-seller-points'] ?? 0n);
  const sellerPointsTax =
    (sums['seller-points-tax'] ?? 0n) - (sums['refund-seller-points-tax'] ?? 0n);
  return {
    sales,
    shipping,
    commission,
    refundedSales,
    refundedShipping,
    refundedCommission,
    disputeDebits,
    disputeReinstated,
    sellerCashback,
    commissionTax,
    refundedCommissionTax,
    sellerPoints,
    sellerPointsTax,
    balance:
      sales +
      shipping -
      commission -
      refundedSales -
      refundedShipping +
      refundedCommission -
      disputeDebits +
      disputeReinstated -
      sellerCashback -
      commissionTax +
      refundedCommissionTax -
      sellerPoints -
      sellerPointsTax,
  };
}

/**
 * What each seller order of one seller is worth now in `currency`: its credits less its debits.
 * The pure form of `LedgerRepository.netBySellerOrder` (the repository sums in the database).
 */
export function netBySellerOrder(
  entries: readonly LedgerEntry[],
  sellerId: Id<'Seller'>,
  currency: string,
): readonly { readonly sellerOrderId: Id<'SellerOrder'>; readonly net: bigint }[] {
  const nets = new Map<Id<'SellerOrder'>, bigint>();
  for (const entry of entries) {
    if (entry.sellerId !== sellerId || entry.amount.currency !== currency) continue;
    const signed = isCredit(entry.kind) ? entry.amount.amount : -entry.amount.amount;
    nets.set(entry.sellerOrderId, (nets.get(entry.sellerOrderId) ?? 0n) + signed);
  }
  return [...nets].map(([sellerOrderId, net]) => ({ sellerOrderId, net }));
}

/**
 * Per currency, the savings of `commission` rows less the parts `refund-commission` rows gave
 * back, by code. Negative when refunds in the window gave back more than the window saved (an
 * earlier month's order refunded now, Hassan L1); a currency that nets to zero is left out.
 */
export function savingsOf(
  groups: readonly { readonly currency: string; readonly kind: string; readonly saved: bigint }[],
): readonly { readonly currency: string; readonly saved: bigint }[] {
  const byCurrency = new Map<string, bigint>();
  for (const group of groups) {
    const sign = group.kind === 'commission' ? 1n : group.kind === 'refund-commission' ? -1n : 0n;
    byCurrency.set(group.currency, (byCurrency.get(group.currency) ?? 0n) + sign * group.saved);
  }
  return [...byCurrency]
    .filter(([, saved]) => saved !== 0n)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([currency, saved]) => ({ currency, saved }));
}
