import type { NumberRange } from '../commission-settings/payout-numbers.tsx';
import type { SellerValue, SellerValueVersion } from '../commission-settings/seller-values.ts';
import { numberFormat } from '../shared/intl.ts';

// Answers of the admin commission routes (apps/api commission-payouts.controller.ts).

export const SETTLEMENT_VIEW_PERMISSION = 'commission-payouts.settlement.view';
export const RATE_EDIT_PERMISSION = 'commission-payouts.commission-rate.edit';

/** A seller's commission rate, and the changes of its own one (ADR-0077). */
export interface CommissionRate {
  readonly sellerId: string;
  readonly now: string;
  readonly timeZone: string;
  /** The rate in force, in basis points (1500 = 15 %). */
  readonly rateBps: number;
  readonly source: 'seller' | 'market';
  readonly marketRateBps: number;
  /** What it pays for a customer who becomes its exclusive one now; null: no lower commission. */
  readonly exclusive: {
    readonly rateBps: number;
    readonly reductionBps: number;
    readonly floorBps: number;
    readonly months: number;
  } | null;
  readonly setting: SellerValue & NumberRange;
  readonly versions: readonly SellerValueVersion[];
}

/**
 * `refund-sale` and `refund-shipping` give goods and delivery fees back (debits);
 * `refund-commission` returns the commission on refunded goods (a credit); the dispute kinds are
 * a debit and its reinstatement; `cashback-seller` is the cashback the seller funds for its
 * exclusive customers (a debit) and `refund-cashback-seller` what a refund returned of it;
 * `commission-tax` is the tax on the commission (a debit) and `refund-commission-tax` what a
 * refund returned of it; `seller-points` is what the seller pays for the extra points it gives and
 * `seller-points-tax` the tax on that (debits), each with its `refund-` kind (a credit).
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

export interface LedgerEntry {
  readonly entryId: string;
  readonly orderId: string;
  readonly sellerOrderId: string;
  readonly orderLineId: string | null;
  readonly kind: LedgerKind;
  readonly direction: 'credit' | 'debit';
  /** Minor units, never negative. */
  readonly amount: string;
  /** In basis points: the commission rate, or the tax rate of a commission tax row; else null. */
  readonly rateBps: number | null;
  /**
   * In minor units: the line amount without GST of a commission row and its refund, the commission
   * taxed of a commission tax row and its refund; else null.
   */
  readonly baseAmount: string | null;
  /**
   * Commission and its refund only: the part a commission reward took off, or that went back to it,
   * in minor units. The amount is already without it.
   */
  readonly rewardAmount: string | null;
  /** The refund or dispute a reversal row comes from. */
  readonly sourceId: string | null;
  readonly occurredAt: string;
  readonly recordedAt: string;
  /** The row Actions menu, named by the API (`open-order`). */
  readonly actions: readonly string[];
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
    /** Minor units; paid for extra points, less what refunds gave back (a debit). Absent: 0. */
    readonly sellerPoints?: string;
    /** Minor units; the tax on that (a debit). Absent: 0. */
    readonly sellerPointsTax?: string;
    /** Minor units; may be negative (a refund after the money was counted). */
    readonly balance: string;
  };
  readonly entries: readonly LedgerEntry[];
  /** Previous and next: the cursor of the next page, null on the last one. */
  readonly nextCursor: string | null;
  /** Page numbers only; null with Previous and next. */
  readonly total: number | null;
  readonly page: number | null;
  readonly pageSize: number;
}

/** 1500 as "15", 1250 as "12.5" in the Market's locale: the percent text of a rate. */
export function percentOf(bps: number, locale: string): string {
  return numberFormat(locale, { maximumFractionDigits: 2 }).format(bps / 100);
}
