// The orders of one payout and its totals (accounting PR 2.4): the answer of
// GET commission-payouts/seller/payouts/:id/orders. The parts are the ones of the day the payout was
// made, and the rate is the one stored with the order.

import type { PagedAnswer } from '@mondapac/ui';

/** Minor units as strings, in the payout's currency; charges are zero or below. */
export interface PayoutOrderParts {
  readonly sales: string;
  readonly delivery: string;
  readonly commission: string;
  /** Goods and delivery given back, less the commission returned. */
  readonly refunds: string;
  /** Disputes, cashback the seller funded and tax on the commission. */
  readonly other: string;
}

export interface PayoutOrder {
  readonly sellerOrderId: string;
  readonly orderId: string | null;
  /** `MP-7K3D-9QXA-2`; null when it cannot be shown. */
  readonly reference: string | null;
  /** Null when it is not known. */
  readonly paidAt: string | null;
  /** Null when only the net of the order is known. */
  readonly parts: PayoutOrderParts | null;
  readonly net: string;
  readonly commissionRate: { readonly minBps: number; readonly maxBps: number } | null;
  readonly actions: readonly string[];
}

/** One page of the list; the sums cover the whole payout, whatever the filter. */
export interface PayoutOrdersAnswer extends PagedAnswer<PayoutOrder> {
  readonly currency: string;
  readonly totals: PayoutOrderParts & {
    readonly net: string;
    /** Orders that count in `net` only. */
    readonly withoutParts: number;
  };
  readonly netted: string;
  readonly transfer: string;
  /** Per tab, for the date and amount filters; and with no filter. */
  readonly counts: Readonly<Record<'all' | 'refunded' | 'other', number>>;
  readonly wholeCounts: Readonly<Record<'all' | 'refunded' | 'other', number>>;
}

export const PAYOUT_ORDERS_SAVED_KEY = 'seller.commission-payouts.payout-orders';
export const PAYOUT_ORDER_VIEWS = ['all', 'refunded', 'other'] as const;
/** The amounts of the filter, in whole units of the payout's currency. */
export const AMOUNT_STEPS = ['10', '50', '100', '500', '1000'] as const;
