import type { Id, Money, Temporal } from '@mondapac/shared-kernel';
import type { DeliveryMethod } from './delivery-method';
import type { Fulfilment } from './order';
import type { OrderCustomerView } from './order-views';
import type { ParsedOrderReference } from './order-reference';
import { fulfilmentStage, type ShipmentStage } from './fulfilment-stage';

// The admin Delivery costs list (Fulfilment menu, phase 5; a super list, CLAUDE.md rule 14): one
// row per paid seller order that has a courier delivery quote, with what the buyer paid for
// delivery, the fleet's price and the platform's margin (all frozen on the seller order at
// placement), and, from shipping, what the platform paid fleets beyond the quote (a fallback
// booking, fleet fees). It only reads `ordering.seller_orders`; shipping's side is advisory and
// fetched after the read unit, so a filter or a sort never uses it.

export const DELIVERY_COST_TABS = [
  'all',
  'cost-over-cap',
  'in-progress',
  'delivered',
  'cancelled',
] as const;
export type DeliveryCostTab = (typeof DELIVERY_COST_TABS)[number];

export const DELIVERY_COST_SORT_KEYS = ['paid', 'buyer-paid', 'fleet-price', 'margin'] as const;
export type DeliveryCostSortKey = (typeof DELIVERY_COST_SORT_KEYS)[number];

/** The sort keys that rank by the platform's own cost figures (they need shipping's key too). */
export const COST_SORT_KEYS: readonly DeliveryCostSortKey[] = ['fleet-price', 'margin'];

export const DELIVERY_COST_ROW_ACTIONS = ['view-order'] as const;
export type DeliveryCostRowAction = (typeof DELIVERY_COST_ROW_ACTIONS)[number];

/** The delivery methods a courier quote exists for (a pickup has none). */
export const COURIER_METHODS = ['instant', 'same_day', 'scheduled'] as const;

export interface DeliveryCostSort {
  readonly key: DeliveryCostSortKey;
  readonly direction: 'asc' | 'desc';
}

/** Where a Previous/Next page starts: after this row, newest payment first. */
export interface DeliveryCostCursor {
  readonly paidAt: Temporal.Instant;
  readonly sellerOrderId: Id<'SellerOrder'>;
}

/** Every field is an AND; null leaves it out. */
export interface DeliveryCostFilter {
  /** The selected rows of an export (seller order ids, at most 200); null on the list itself. */
  readonly ids: readonly string[] | null;
  readonly tab: DeliveryCostTab;
  /** A seller order id or an order id, exact. */
  readonly reference: string | null;
  /** An order reference typed as `MP-XXXX-XXXX` (seller part optional). */
  readonly orderReference: ParsedOrderReference | null;
  readonly deliveryMethod: (typeof COURIER_METHODS)[number] | null;
  /** The fleet quoted at placement (shipping's fleet code). */
  readonly fleet: string | null;
  readonly sellerId: Id<'Seller'> | null;
  readonly paidFrom: Temporal.Instant | null;
  readonly paidTo: Temporal.Instant | null;
  readonly parties: {
    readonly accountIds: readonly Id<'Account'>[];
    readonly sellerIds: readonly Id<'Seller'>[];
  } | null;
}

export interface DeliveryCostRecord {
  readonly sellerOrderId: Id<'SellerOrder'>;
  /** The seller order's reference as people see it (`MP-7K3D-9QXA-2`). */
  readonly reference: string;
  readonly orderId: Id<'Order'>;
  readonly sellerId: Id<'Seller'>;
  readonly accountId: Id<'Account'>;
  readonly paidAt: Temporal.Instant;
  readonly deliveryMethod: DeliveryMethod;
  readonly fulfilment: Fulfilment;
  readonly acceptedAt: Temporal.Instant | null;
  readonly readyAt: Temporal.Instant | null;
  readonly cancelledAt: Temporal.Instant | null;
  readonly deliveredAt: Temporal.Instant | null;
  /** The fleet quoted at placement. */
  readonly fleet: string;
  /** The fleet's price at placement (the quote). */
  readonly fleetPrice: Money;
  /** The platform's margin on top of the quote at placement. */
  readonly margin: Money;
  /** What the buyer paid for delivery, tax included. */
  readonly buyerPaid: Money;
  /** The seller order's total and the gross of the refunds not failed: for the stage only. */
  readonly total: Money;
  readonly refunded: Money;
  /** Ordering's own "Cost over cap" flag (shipping's event) while the part is still open. */
  readonly costOverCap: boolean;
}

/** What shipping says the platform paid beyond the quote; every field null/false when it paid none. */
export interface DeliveryCostExtra {
  readonly fallbackFleet: string | null;
  readonly bookedPrice: Money | null;
  readonly absorbed: Money | null;
  readonly capMinor: number | null;
  readonly overCap: boolean;
  readonly feesPaid: Money | null;
}

export interface DeliveryCostRow extends Omit<DeliveryCostRecord, 'fleetPrice' | 'margin'> {
  readonly stage: ShipmentStage;
  /**
   * The fleet's price and the platform's margin: financial detail that needs
   * `shipping.carrier-delivery.view` too. Null without it, or when shipping cannot answer.
   */
  readonly fleetPrice: Money | null;
  readonly margin: Money | null;
  /** Null when shipping's side is not available (see `costsAvailable`). */
  readonly extra: DeliveryCostExtra | null;
  /**
   * The platform's result on this delivery: the margin, less what it absorbed in a fallback and the
   * fleet fees. Null while shipping's side is not available. Negative: the platform lost money.
   */
  readonly net: Money | null;
  readonly storeName: string | null;
  /** PERSONAL DATA; null without the customer key or when the lookup failed. */
  readonly customer: OrderCustomerView | null;
  readonly actions: readonly DeliveryCostRowAction[];
}

export interface DeliveryCostTabCounts {
  readonly all: number;
  readonly costOverCap: number;
  readonly inProgress: number;
  readonly delivered: number;
  readonly cancelled: number;
}

export const NO_DELIVERY_COST_COUNTS: DeliveryCostTabCounts = {
  all: 0,
  costOverCap: 0,
  inProgress: 0,
  delivered: 0,
  cancelled: 0,
};

export interface DeliveryCostPage {
  readonly rows: readonly DeliveryCostRow[];
  readonly counts: DeliveryCostTabCounts;
  /** Page numbers: the total, the page and its size. Previous/Next: total and page are null. */
  readonly total: number | null;
  readonly page: number | null;
  readonly pageSize: number;
  readonly nextCursor: string | null;
  readonly searchCapped: boolean;
  readonly searchScope: 'customers-and-stores' | 'stores' | null;
  /** False when shipping's side could not be read: every `extra` and `net` is then null. */
  readonly costsAvailable: boolean;
}

/** The total of a tab, from the tab counts. */
export function tabTotal(counts: DeliveryCostTabCounts, tab: DeliveryCostTab): number {
  switch (tab) {
    case 'cost-over-cap':
      return counts.costOverCap;
    case 'in-progress':
      return counts.inProgress;
    case 'delivered':
      return counts.delivered;
    case 'cancelled':
      return counts.cancelled;
    default:
      return counts.all;
  }
}

/** The stage of a row: the shared rule of `fulfilmentStage`, the refund read from the amounts. */
export function deliveryCostStage(
  record: Pick<
    DeliveryCostRecord,
    'fulfilment' | 'acceptedAt' | 'readyAt' | 'cancelledAt' | 'total' | 'refunded'
  >,
): ShipmentStage {
  return fulfilmentStage({
    ...record,
    refundedInFull: record.total.amount > 0n && record.refunded.amount === record.total.amount,
  });
}

/**
 * The net of one delivery: margin - absorbed - fleet fees, in the Market currency. Null when any
 * amount is in another currency (it never happens inside one Market, so nothing is shown rather
 * than a wrong number), and when a fallback happened but its absorbed cost is unknown.
 */
export function deliveryNet(margin: Money, extra: DeliveryCostExtra | null): Money | null {
  if (extra === null) return null;
  // A fallback whose price could not be read: what was absorbed is unknown, so a net would look
  // better than it may be. Show nothing rather than an optimistic number.
  if (extra.fallbackFleet !== null && extra.absorbed === null) return null;
  const parts = [extra.absorbed, extra.feesPaid];
  let amount = margin.amount;
  for (const part of parts) {
    if (part === null) continue;
    if (part.currency !== margin.currency) return null;
    amount -= part.amount;
  }
  return { amount, currency: margin.currency };
}
