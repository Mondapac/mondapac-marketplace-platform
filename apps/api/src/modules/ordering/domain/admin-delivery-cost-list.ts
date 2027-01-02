import type { Id, Money, Temporal } from '@mondapac/shared-kernel';
import type { DeliveryAttention, DeliveryMethod } from './delivery-method';
import type { Fulfilment } from './order';
import type { OrderCustomerView } from './order-views';
import type { ParsedOrderReference } from './order-reference';
import { fulfilmentStage, type ShipmentStage } from './fulfilment-stage';

// The admin Delivery costs list (Fulfilment menu, phase 5; a super list, CLAUDE.md rule 14): one
// row per paid seller order that has a courier delivery quote, with the fleet's price and the
// platform's margin (frozen on the seller order at placement), what the buyer paid for delivery
// after free delivery and refunds, and, from shipping, what the platform paid fleets beyond the
// quote (a fallback booking, fleet fees). It only reads `ordering`'s tables; shipping's side is
// advisory and fetched after the read unit, so a filter or a sort never uses it.

export const DELIVERY_COST_TABS = [
  'all',
  'cost-over-cap',
  'in-progress',
  'delivered',
  'cancelled',
] as const;
export type DeliveryCostTab = (typeof DELIVERY_COST_TABS)[number];

/**
 * Not by what the buyer paid: it is the fee less the free delivery and the refunds, so ranking by
 * it would need a sum over two tables on every read.
 */
export const DELIVERY_COST_SORT_KEYS = ['paid', 'fleet-price', 'margin'] as const;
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
  /**
   * What the buyer paid for delivery, tax included: the delivery price, less the free delivery the
   * platform gave and the delivery money given back by the refunds that succeeded.
   */
  readonly buyerPaid: Money;
  /** The seller order's total and the gross of the refunds not failed: for the stage only. */
  readonly total: Money;
  readonly refunded: Money;
  /** Whether ordering noted that shipping booked a courier (it can miss one, see `deliveryNet`). */
  readonly courierBooked: boolean;
  readonly deliveryAttention: DeliveryAttention | null;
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
  /** The trip as the courier itself charged it; null while it charged none. */
  readonly chargedPrice: Money | null;
  /** The courier's credits (below zero) and the trip of a replaced one; null while it charged nothing. */
  readonly chargedOther: Money | null;
}

/**
 * Why a row has its net or none: `known`; `waiting` (no courier booked yet); `not-counted` (closed
 * before a courier was booked, so there was no delivery); `unknown` (the courier's cost cannot be told).
 */
export const DELIVERY_NET_STATUSES = ['known', 'waiting', 'not-counted', 'unknown'] as const;
export type DeliveryNetStatus = (typeof DELIVERY_NET_STATUSES)[number];

export type DeliveryNet =
  | { readonly status: 'known'; readonly amount: Money }
  | { readonly status: Exclude<DeliveryNetStatus, 'known'>; readonly amount: null };

export interface DeliveryCostRow extends Omit<
  DeliveryCostRecord,
  'fleetPrice' | 'margin' | 'courierBooked' | 'deliveryAttention'
> {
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
   * The platform's result on this delivery: what the buyer paid less the courier's cost
   * (`deliveryNet`). Negative: the platform lost money. Null unless `netStatus` is `known`.
   */
  readonly net: Money | null;
  /** Null while shipping's side is not available. */
  readonly netStatus: DeliveryNetStatus | null;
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

const refundedInFull = (record: Pick<DeliveryCostRecord, 'total' | 'refunded'>): boolean =>
  record.total.amount > 0n && record.refunded.amount === record.total.amount;

/** The stage of a row: the shared rule of `fulfilmentStage`, the refund read from the amounts. */
export function deliveryCostStage(
  record: Pick<
    DeliveryCostRecord,
    'fulfilment' | 'acceptedAt' | 'readyAt' | 'cancelledAt' | 'total' | 'refunded'
  >,
): ShipmentStage {
  return fulfilmentStage({
    ...record,
    refundedInFull: refundedInFull(record),
  });
}

/**
 * The platform's result on one delivery, `net` of the list: what the buyer paid less what the
 * courier cost. Amounts include tax, so it is a gross margin before tax, not a profit.
 *
 * - The courier cost is what the courier says it charged for the trip, else the price of the fleet
 *   that was really booked (the fallback's own price when the fleet changed, even when it is cheaper;
 *   else the quote), plus the fleet fees and the courier's other charges.
 * - A courier cancelled after it was booked costs its fees only. A part that is still open then
 *   waits for another courier.
 * - No courier yet (`waiting`), a part closed before a courier was booked (`not-counted`) and a cost
 *   nobody can tell (`unknown`) have no net: a number there would look better than it may be.
 *
 * Null while shipping's side is not available.
 */
export function deliveryNet(
  record: Pick<
    DeliveryCostRecord,
    | 'buyerPaid'
    | 'fleetPrice'
    | 'fulfilment'
    | 'cancelledAt'
    | 'total'
    | 'refunded'
    | 'courierBooked'
    | 'deliveryAttention'
  >,
  extra: DeliveryCostExtra | null,
): DeliveryNet | null {
  if (extra === null) return null;
  const without = (status: Exclude<DeliveryNetStatus, 'known'>) => ({ status, amount: null });
  const toShip = record.fulfilment === 'to-ship';
  const closed = record.cancelledAt !== null || refundedInFull(record);
  // A picked-up parcel, or a fallback booking, proves a courier whose booking was not noted.
  const booked = record.courierBooked || !toShip || extra.fallbackFleet !== null;
  const attention = record.fulfilment === 'delivered' ? null : record.deliveryAttention;
  // The fleet never answered a booking or a cancel: whether a courier is due is not known.
  if (toShip && (attention === 'carrier-unknown' || attention === 'cancel-unknown')) {
    return without('unknown');
  }
  if (!booked) return without(closed ? 'not-counted' : 'waiting');
  const courierGone =
    (toShip && closed) || attention === 'carrier-cancelled' || attention === 'no-carrier';
  if (courierGone && !closed) return without('waiting');
  let price: Money | null = extra.chargedPrice;
  if (!courierGone && price === null) {
    price = extra.fallbackFleet === null ? record.fleetPrice : extra.bookedPrice;
    if (price === null) return without('unknown');
  }
  const { currency } = record.buyerPaid;
  let amount = record.buyerPaid.amount;
  for (const cost of [price, extra.feesPaid, extra.chargedOther]) {
    if (cost === null) continue;
    // It never happens inside one Market: nothing is shown rather than a wrong number.
    if (cost.currency !== currency) return without('unknown');
    amount -= cost.amount;
  }
  return { status: 'known', amount: { amount, currency } };
}
