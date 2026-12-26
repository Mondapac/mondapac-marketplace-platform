// Answers of the seller ledger route (apps/api commission-payouts.controller.ts).

export const EARNINGS_VIEW_PERMISSION = 'commission-payouts.earnings.view';

/**
 * `refund-sale` and `refund-shipping` give goods and delivery fees back (debits);
 * `refund-commission` returns the commission on refunded goods (a credit); the dispute kinds are
 * a debit and its reinstatement; `cashback-seller` is the cashback the seller funds for its
 * exclusive customers (a debit) and `refund-cashback-seller` what a refund returned of it;
 * `commission-tax` is the tax on the commission (a debit) and `refund-commission-tax` what a
 * refund returned of it.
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
  | 'refund-commission-tax';

export interface LedgerEntry {
  readonly entryId: string;
  readonly orderId: string;
  readonly kind: LedgerKind;
  readonly direction: 'credit' | 'debit';
  /** Minor units, never negative. */
  readonly amount: string;
  readonly occurredAt: string;
}

export interface Ledger {
  readonly sellerId: string;
  readonly currency: string;
  readonly totals: {
    readonly sales: string;
    readonly shipping: string;
    readonly commission: string;
    readonly refundedSales: string;
    readonly refundedShipping: string;
    readonly refundedCommission: string;
    readonly disputeDebits: string;
    readonly disputeReinstated: string;
    /** Minor units; cashback the seller funded for its exclusive customers (a debit). */
    readonly sellerCashback: string;
    /** Minor units; the tax on the commission (a debit). Absent from an older API: read it as 0. */
    readonly commissionTax?: string;
    /** Minor units; tax on the commission returned on refunds (a credit). Absent: read it as 0. */
    readonly refundedCommissionTax?: string;
    /** Minor units; may be negative (a refund after the money was counted). */
    readonly balance: string;
  };
  readonly entries: readonly LedgerEntry[];
  readonly nextCursor: string | null;
}
