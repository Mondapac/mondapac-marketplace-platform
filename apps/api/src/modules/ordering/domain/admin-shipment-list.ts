import type { ParsedOrderReference } from './order-reference';
import type { Id, Money, Temporal } from '@mondapac/shared-kernel';
import type { DeliveryDelayView } from './delivery-delay';
import type { DeliveryAttention, DeliveryMethod } from './delivery-method';
import type { CancelKind, Fulfilment, RejectReason } from './order';
import type { OrderCustomerView } from './order-views';
import { fulfilmentStage, SHIPMENT_STAGES, type ShipmentStage } from './fulfilment-stage';

// The admin Shipments list (panel menu v2, Sales > Shipments; a super list, CLAUDE.md rule 14):
// one row per seller order of a paid order, with how it travels and where it stands. It only reads
// `ordering.seller_orders` and its order; it never changes a seller order. The carrier's own
// progress lives in `shipping` and is not read here.

export { SHIPMENT_STAGES, type ShipmentStage };

export const SHIPMENT_ROW_ACTIONS = ['view-order', 'copy-tracking-reference'] as const;
export type ShipmentRowAction = (typeof SHIPMENT_ROW_ACTIONS)[number];

/**
 * `accept-by`: the seller's deadline to answer, soonest first ascending (the awaiting queue);
 * `ready`: the ready mark, oldest first ascending (the pickups waiting for their buyer, whose
 * automatic cancel counts from it).
 */
export const SHIPMENT_SORT_KEYS = [
  'paid',
  'accept-by',
  'ready',
  'shipped',
  'delivered',
  'total',
] as const;
export type ShipmentSortKey = (typeof SHIPMENT_SORT_KEYS)[number];

/** Where a Previous/Next page starts: after this row, newest payment first. */
export interface ShipmentCursor {
  readonly paidAt: Temporal.Instant;
  readonly sellerOrderId: Id<'SellerOrder'>;
}

export interface ShipmentSort {
  readonly key: ShipmentSortKey;
  readonly direction: 'asc' | 'desc';
}

/**
 * The courier tabs of the Shipments list (Fulfilment phase 5), in the order the page shows them:
 * the delivery by fleet stage of the parts that have or need a courier (never a pickup). `all` is
 * every such part. A part is in one tab only, except `all`.
 */
export const COURIER_TABS = [
  'waiting',
  'problems',
  'booked',
  'on-the-way',
  'delivered',
  'all',
] as const;
export type CourierTab = (typeof COURIER_TABS)[number];

/**
 * The tabs of the admin Pickups list (Fulfilment phase 5): the pickup parts (delivery method
 * `pickup`) by where the handover stands. `waiting`: ready, the buyer has not collected;
 * `collected`: handed over; `uncollected`: cancelled by the platform because nobody collected in
 * time; `all`: every pickup part, cancelled for another reason too.
 */
export const PICKUP_TABS = ['waiting', 'collected', 'uncollected', 'all'] as const;
export type PickupTab = (typeof PICKUP_TABS)[number];

/** Every field is an AND; null leaves it out. */
export interface ShipmentListFilter {
  /** The selected rows of an export (seller order ids, at most 200); null on the list itself. */
  readonly ids: readonly string[] | null;
  readonly stage: ShipmentStage | null;
  /** A seller order id or an order id, exact. */
  readonly reference: string | null;
  /** An order reference typed as `MP-XXXX-XXXX` (seller part optional); matches the order's rows. */
  readonly orderReference?: ParsedOrderReference | null;
  /** A tracking reference the seller typed, exact. */
  readonly trackingRef: string | null;
  readonly deliveryMethod: DeliveryMethod | null;
  /** `any`: every seller order that needs an admin; or one attention code. */
  readonly attention: DeliveryAttention | 'any' | null;
  /**
   * True: only seller orders flagged "Cost over cap" (the platform's fallback fleet cost passed the
   * Market's cap) that are still open (not delivered, cancelled or refunded in full). Not a courier
   * problem; separate from `attention`. Absent or false leaves it out.
   */
  readonly costOverCap?: boolean;
  /** A courier tab: only parts that have or need a courier, in that fleet stage. Absent leaves it out. */
  readonly courier?: CourierTab | null;
  /** A pickup tab: only pickup parts, by where the handover stands. Absent leaves it out. */
  readonly pickup?: PickupTab | null;
  /** Who cancelled it (cancelled seller orders only). */
  readonly cancelKind: CancelKind | null;
  /** The fleet quoted at placement (shipping's fleet code). */
  readonly fleet: string | null;
  readonly sellerId: Id<'Seller'> | null;
  /** Paid at or after `paidFrom`, before `paidTo`. */
  readonly paidFrom: Temporal.Instant | null;
  readonly paidTo: Temporal.Instant | null;
  /** Shipped at or after `shippedFrom`, before `shippedTo`. */
  readonly shippedFrom: Temporal.Instant | null;
  readonly shippedTo: Temporal.Instant | null;
  readonly parties: {
    readonly accountIds: readonly Id<'Account'>[];
    readonly sellerIds: readonly Id<'Seller'>[];
  } | null;
}

export interface ShipmentListRecord {
  readonly sellerOrderId: Id<'SellerOrder'>;
  /** The seller order's reference as people see it (`MP-7K3D-9QXA-2`). */
  readonly reference: string;
  readonly orderId: Id<'Order'>;
  readonly sellerId: Id<'Seller'>;
  readonly accountId: Id<'Account'>;
  readonly paidAt: Temporal.Instant;
  readonly deliveryMethod: DeliveryMethod;
  readonly deliveryWindow: {
    readonly start: Temporal.Instant;
    readonly end: Temporal.Instant;
  } | null;
  readonly fulfilment: Fulfilment;
  /** When the seller accepted it (or the payment time where the step is off); null until then. */
  readonly acceptedAt: Temporal.Instant | null;
  /** The seller's deadline to accept or reject; null where the Market's step is off. */
  readonly acceptBy: Temporal.Instant | null;
  readonly readyAt: Temporal.Instant | null;
  /** The stored collect deadline (ADR-0064); null where it is worked out at each read. */
  readonly collectDeadlineAt: Temporal.Instant | null;
  /** When it was cancelled before shipping, who did, and the seller's reason for a reject. */
  readonly cancelledAt: Temporal.Instant | null;
  readonly cancelKind: CancelKind | null;
  readonly rejectReason: RejectReason | null;
  /**
   * Whether the platform's automatic cancels apply (paid after they existed; owner decision of
   * 30 Nov 2026, only new orders). Older orders are never cancelled at a deadline.
   */
  readonly autoCancelApplies: boolean;
  readonly shippedAt: Temporal.Instant | null;
  readonly deliveredAt: Temporal.Instant | null;
  /** The carrier the seller named when shipping, and its tracking reference. */
  readonly carrier: string | null;
  readonly trackingRef: string | null;
  /** The fleet quoted at placement; null for a pickup and older orders. */
  readonly fleet: string | null;
  readonly deliveryAttention: DeliveryAttention | null;
  /** The platform's fallback fleet cost passed the cap and the seller order is still open. */
  readonly costOverCap: boolean;
  /**
   * What the buyer paid for delivery, tax included (the fee plus its tax where the price excluded
   * it), and the seller order's total.
   */
  readonly shipping: Money;
  readonly total: Money;
  /** The gross of the refunds not failed. */
  readonly refunded: Money;
}

export interface ShipmentStageCounts {
  readonly awaitingAcceptance: number;
  readonly toPrepare: number;
  readonly ready: number;
  readonly shipped: number;
  readonly delivered: number;
  readonly cancelled: number;
  readonly refunded: number;
  /**
   * Ready pickups still waiting for their buyer (not cancelled, not refunded in full): the
   * "Pickup not collected" queue, a part of `ready`.
   */
  readonly pickupWaiting: number;
  /** Seller orders of paid orders that need an admin (any stage). */
  readonly attention: number;
  /** Open seller orders flagged "Cost over cap" (not a courier problem; not in `attention`). */
  readonly costOverCap: number;
  /** The courier tabs (Fulfilment phase 5). */
  readonly courier: CourierTabCounts;
  /** The pickup tabs (Fulfilment phase 5): pickup parts only. */
  readonly pickup: PickupTabCounts;
}

/** The courier tabs' counts: courier parts only, each in one tab (`all` is every courier part). */
export type CourierTabCounts = Readonly<Record<CourierTab, number>>;

/** The pickup tabs' counts: pickup parts only, each in one tab (`all` is every pickup part). */
export type PickupTabCounts = Readonly<Record<PickupTab, number>>;

/** Where shipping's real-time carrier delivery stands (shipping's own five progress values). */
export const SHIPMENT_CARRIER_PROGRESS = [
  'booked',
  'picked-up',
  'delivered',
  'exception',
  'cancelled',
] as const;
export type ShipmentCarrierProgressValue = (typeof SHIPMENT_CARRIER_PROGRESS)[number];

/**
 * What the real-time carrier last reported for a seller order, read from shipping after the
 * list's read unit (advisory, display only). Never the carrier reference or the tracking link.
 */
export interface ShipmentCarrierProgress {
  readonly progress: ShipmentCarrierProgressValue;
  /** The carrier's last raw status code, of a safe shape only; null otherwise. */
  readonly carrierStatus: string | null;
  /** When the platform recorded the last change, not the carrier's event time. */
  readonly updatedAt: Temporal.Instant;
  readonly proofOfDelivery: boolean;
  /** The fleet will be late, with the new time; null when on time or over. */
  readonly delay: DeliveryDelayView | null;
  /** The fleet that holds the booking; it may differ from the row's quoted `fleet`. */
  readonly fleet: string;
}

export interface ShipmentListRow extends ShipmentListRecord {
  readonly stage: ShipmentStage;
  /**
   * Null when the seller order has no carrier booking (a pickup, a seller-shipped order, not yet
   * booked) or when the progress is not available (see `carrierProgressAvailable`). Distinct
   * from `carrier`, the carrier the seller named, which this never touches.
   */
  readonly carrierProgress: ShipmentCarrierProgress | null;
  /**
   * When the platform cancels a ready pickup its buyer has not collected (`collectDeadlineOf`:
   * the ready mark plus the Market's ready grace). Null for anything else, for an order the
   * automatic cancels do not apply to, while refunds are off, or when the Market's acceptance
   * settings could not be read.
   */
  readonly collectBy: Temporal.Instant | null;
  readonly storeName: string | null;
  /** PERSONAL DATA; null without the customer key or when the lookup failed. */
  readonly customer: OrderCustomerView | null;
  readonly actions: readonly ShipmentRowAction[];
}

export interface ShipmentListPage {
  readonly rows: readonly ShipmentListRow[];
  readonly counts: ShipmentStageCounts;
  /**
   * Page numbers (List paging `pages`): the total, the page and its size. Previous/Next
   * (`prev-next`, or past row 1,000,000): total and page are null and `nextCursor` leads on.
   */
  readonly total: number | null;
  readonly page: number | null;
  readonly pageSize: number;
  readonly nextCursor: string | null;
  readonly searchCapped: boolean;
  readonly searchScope: 'customers-and-stores' | 'stores' | null;
  /**
   * False when the carrier progress could not be read for this page (the admin lacks
   * `shipping.carrier-delivery.view`, or shipping failed): every `carrierProgress` is then null
   * and means "not available", not "no booking".
   */
  readonly carrierProgressAvailable: boolean;
}

/** The stage of a row: the shared rule of `fulfilmentStage`, the refund read from the amounts. */
export function shipmentStage(
  record: Pick<
    ShipmentListRecord,
    'fulfilment' | 'acceptedAt' | 'readyAt' | 'cancelledAt' | 'total' | 'refunded'
  >,
): ShipmentStage {
  return fulfilmentStage({
    ...record,
    refundedInFull: record.total.amount > 0n && record.refunded.amount === record.total.amount,
  });
}

/** Every count at zero: an export's pages, which never show the tabs. */
export const NO_SHIPMENT_COUNTS: ShipmentStageCounts = {
  awaitingAcceptance: 0,
  toPrepare: 0,
  ready: 0,
  shipped: 0,
  delivered: 0,
  cancelled: 0,
  refunded: 0,
  pickupWaiting: 0,
  attention: 0,
  costOverCap: 0,
  courier: { waiting: 0, problems: 0, booked: 0, 'on-the-way': 0, delivered: 0, all: 0 },
  pickup: { waiting: 0, collected: 0, uncollected: 0, all: 0 },
};

/** The sum of the stage counts: every paid seller order once (the All tab). */
export const allShipments = (counts: ShipmentStageCounts): number =>
  counts.awaitingAcceptance +
  counts.toPrepare +
  counts.ready +
  counts.shipped +
  counts.delivered +
  counts.cancelled +
  counts.refunded;

/**
 * The row actions of one shipment. Opening the order needs the same view key as the list; the
 * tracking reference exists only once the seller typed one. Delivery changes stay with the seller
 * and the carrier: an admin has no shipment action here.
 */
export function shipmentRowActions(record: ShipmentListRecord): readonly ShipmentRowAction[] {
  const actions: ShipmentRowAction[] = ['view-order'];
  if (record.trackingRef !== null) actions.push('copy-tracking-reference');
  return actions;
}
