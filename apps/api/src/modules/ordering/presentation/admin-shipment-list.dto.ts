import { ApiProperty } from '@nestjs/swagger';
import {
  SHIPMENT_CARRIER_PROGRESS,
  SHIPMENT_ROW_ACTIONS,
  SHIPMENT_STAGES,
  type ShipmentListPage,
} from '../domain/admin-shipment-list';
import { DELIVERY_METHODS } from '../domain/delivery-method';
import { CANCEL_KINDS, REJECT_REASONS } from '../domain/order';
import { DeliveryDelayBody, deliveryDelayBody } from './delivery-delay.dto';
import { moneyBody } from './http-answers';
import { MoneyView, OrderCustomerBody } from './orders.dto';

// The answer of GET /ordering/admin/shipments: ids, codes, minor-unit strings and instants, plus
// the store name and (for an admin who may see customers) the customer's name and email. Never
// the delivery address.

export class ShipmentWindowBody {
  @ApiProperty({ format: 'date-time' }) start!: string;
  @ApiProperty({ format: 'date-time' }) end!: string;
}

export class ShipmentCarrierProgressBody {
  @ApiProperty({
    enum: SHIPMENT_CARRIER_PROGRESS,
    description: 'Where the real-time carrier delivery stands, as shipping tracks it.',
  })
  progress!: string;
  @ApiProperty({
    type: String,
    nullable: true,
    description:
      "The carrier's last raw status code (letters, digits, `_`, `.`, `-`; 1 to 60). Null " +
      'when the stored code is of any other shape. Carrier text: show it as plain text.',
  })
  carrierStatus!: string | null;
  @ApiProperty({
    format: 'date-time',
    description:
      'Carrier update received: when the platform recorded the last change of progress or ' +
      "carrier status (a webhook or poll it took), not the carrier's own event time.",
  })
  updatedAt!: string;
  @ApiProperty({ description: 'Whether the fleet reported proof of delivery.' })
  proofOfDelivery!: boolean;
  @ApiProperty({
    type: DeliveryDelayBody,
    nullable: true,
    description: 'The fleet said it will be late; null when on time or once the delivery is over.',
  })
  delay!: DeliveryDelayBody | null;
  @ApiProperty({
    description:
      "The fleet that holds the booking (shipping's code); it may differ from the row's quoted " +
      '`fleet` when a fallback fleet carried the order.',
  })
  fleet!: string;
}

export class ShipmentListRowBody {
  @ApiProperty({ format: 'uuid' }) sellerOrderId!: string;
  @ApiProperty({ format: 'uuid' }) orderId!: string;
  @ApiProperty({
    example: 'MP-7K3D-9QXA-2',
    description: "The seller order's reference, as shown to people: the order's plus its place.",
  })
  reference!: string;
  @ApiProperty({ format: 'uuid' }) sellerId!: string;
  @ApiProperty({
    type: String,
    nullable: true,
    description: "The store's public name; seller text, escape it.",
  })
  storeName!: string | null;
  @ApiProperty({ format: 'uuid', description: "The order's customer account." })
  accountId!: string;
  @ApiProperty({
    type: OrderCustomerBody,
    nullable: true,
    description:
      'Null without identity.customer-account.view or when the lookup failed. Personal data.',
  })
  customer!: OrderCustomerBody | null;
  @ApiProperty({ format: 'date-time', description: 'When the order was paid.' }) paidAt!: string;
  @ApiProperty({ enum: DELIVERY_METHODS }) deliveryMethod!: string;
  @ApiProperty({
    type: ShipmentWindowBody,
    nullable: true,
    description: 'The buyer window of a scheduled delivery.',
  })
  deliveryWindow!: ShipmentWindowBody | null;
  @ApiProperty({ enum: SHIPMENT_STAGES }) stage!: string;
  @ApiProperty({ enum: ['to-ship', 'shipped', 'delivered'] }) fulfilment!: string;
  @ApiProperty({
    type: String,
    nullable: true,
    format: 'date-time',
    description:
      'When the seller accepted it (the payment time where the acceptance step is off); null ' +
      'while it waits for the seller.',
  })
  acceptedAt!: string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    format: 'date-time',
    description:
      "The seller's deadline to accept or reject; past it the platform cancels and refunds. " +
      'Null where the acceptance step is off and on older orders.',
  })
  acceptBy!: string | null;
  @ApiProperty({ type: String, nullable: true, format: 'date-time' }) readyAt!: string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    format: 'date-time',
    description: 'When it was cancelled before shipping; null otherwise.',
  })
  cancelledAt!: string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    enum: CANCEL_KINDS,
    description:
      'Who cancelled it: admin, seller-rejected, customer, or the platform at a deadline ' +
      '(expired: no answer; not-ready; uncollected: a pickup not collected). Set exactly with ' +
      '`cancelledAt`.',
  })
  cancelKind!: string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    enum: REJECT_REASONS,
    description: "The seller's reason, exactly when `cancelKind` is seller-rejected.",
  })
  rejectReason!: string | null;
  @ApiProperty({ type: String, nullable: true, format: 'date-time' }) shippedAt!: string | null;
  @ApiProperty({ type: String, nullable: true, format: 'date-time' }) deliveredAt!: string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'The carrier the seller named; seller text, escape it.',
  })
  carrier!: string | null;
  @ApiProperty({ type: String, nullable: true, description: 'Seller text, escape it.' })
  trackingRef!: string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    description: "The fleet quoted at placement (shipping's code).",
  })
  fleet!: string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    enum: [
      'no-carrier',
      'carrier-unknown',
      'cancel-unknown',
      'carrier-exception',
      'carrier-cancelled',
    ],
    description: 'Set when the seller order needs an admin.',
  })
  deliveryAttention!: string | null;
  @ApiProperty({
    description:
      "The platform's fallback fleet cost passed the Market's cap and the seller order is still open (not delivered, cancelled or refunded in full). Not a courier problem.",
  })
  costOverCap!: boolean;
  @ApiProperty({
    type: ShipmentCarrierProgressBody,
    nullable: true,
    description:
      "What the real-time carrier last reported (shipping's carrier progress; never the " +
      'carrier reference or tracking link). Null when the seller order has no carrier booking, ' +
      'or when `carrierProgressAvailable` is false. Unrelated to `carrier`, the carrier the ' +
      'seller named.',
  })
  carrierProgress!: ShipmentCarrierProgressBody | null;
  @ApiProperty({
    type: String,
    nullable: true,
    format: 'date-time',
    description:
      'When the platform cancels and refunds a ready pickup its buyer has not collected (the ' +
      "ready mark plus the Market's ready grace). Null for anything else, for older orders the " +
      'automatic cancels do not apply to, while refunds are off, or when the acceptance ' +
      'settings could not be read.',
  })
  collectBy!: string | null;
  @ApiProperty({
    type: MoneyView,
    description:
      'What the buyer paid for delivery, tax included (fee plus its tax where excluded).',
  })
  shipping!: MoneyView;
  @ApiProperty({ type: MoneyView }) total!: MoneyView;
  @ApiProperty({ type: MoneyView, description: 'The gross of the refunds not failed.' })
  refunded!: MoneyView;
  @ApiProperty({
    enum: SHIPMENT_ROW_ACTIONS,
    isArray: true,
    description: "The row's Actions menu, as the server allows it for this caller and row.",
  })
  actions!: string[];
}

export class ShipmentStageCountsBody {
  @ApiProperty({ description: 'Paid, not yet accepted or rejected by the seller.' })
  awaitingAcceptance!: number;
  @ApiProperty({ description: 'Accepted, not ready.' }) toPrepare!: number;
  @ApiProperty() ready!: number;
  @ApiProperty() shipped!: number;
  @ApiProperty() delivered!: number;
  @ApiProperty({ description: 'Cancelled before shipping (any `cancelKind`).' })
  cancelled!: number;
  @ApiProperty({ description: 'Not cancelled, but refunded in full before shipping.' })
  refunded!: number;
  @ApiProperty({
    description: 'Ready pickups still waiting for their buyer (a part of `ready`).',
  })
  pickupWaiting!: number;
  @ApiProperty({ description: 'Seller orders that need an admin, any stage.' }) attention!: number;
  @ApiProperty({
    description: 'Open seller orders flagged Cost over cap (not a courier problem).',
  })
  costOverCap!: number;
  @ApiProperty({
    description:
      'The courier tabs: parts that have or need a courier (never a pickup), by fleet stage. ' +
      'Each part is in one tab; `all` is every courier part.',
    example: { waiting: 4, problems: 3, booked: 5, 'on-the-way': 9, delivered: 31, all: 52 },
  })
  courier!: Record<'waiting' | 'problems' | 'booked' | 'on-the-way' | 'delivered' | 'all', number>;
  @ApiProperty({
    description:
      'The pickup tabs: pickup parts only, by where the handover stands. Each part is in one ' +
      'tab except `all`, which is every pickup part.',
    example: { waiting: 2, collected: 40, uncollected: 3, all: 48 },
  })
  pickup!: Record<'waiting' | 'collected' | 'uncollected' | 'all', number>;
}

export class ShipmentListPageBody {
  @ApiProperty({ type: [ShipmentListRowBody] }) shipments!: ShipmentListRowBody[];
  @ApiProperty({
    type: ShipmentStageCountsBody,
    description: "The Market's shipments per stage, whatever the page or filter (the tab counts).",
  })
  counts!: ShipmentStageCountsBody;
  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'The shipments that match the filter; null on a Previous/Next page.',
  })
  total!: number | null;
  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'This page, from 1; null on a Previous/Next page.',
  })
  page!: number | null;
  @ApiProperty({ description: 'Rows per page (the `limit` on a Previous/Next page).' })
  pageSize!: number;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Previous/Next paging: the `cursor` of the next page; null on the last one.',
  })
  nextCursor!: string | null;
  @ApiProperty({
    description:
      'True when `search` matched more than 200 customers or stores, so some are left out.',
  })
  searchCapped!: boolean;
  @ApiProperty({
    type: String,
    nullable: true,
    enum: ['customers-and-stores', 'stores'],
    description: 'What `search` looked in; null without `search`.',
  })
  searchScope!: 'customers-and-stores' | 'stores' | null;
  @ApiProperty({
    description:
      'False when the carrier progress could not be read for this page (no ' +
      '`shipping.carrier-delivery.view`, or shipping failed): every `carrierProgress` is null ' +
      'and the column shows "Not available". True: a null `carrierProgress` means no booking.',
  })
  carrierProgressAvailable!: boolean;
}

const instant = (value: { toString(): string } | null) =>
  value === null ? null : value.toString();

export function shipmentListPageBody(page: ShipmentListPage): ShipmentListPageBody {
  return {
    shipments: page.rows.map((row) => ({
      sellerOrderId: row.sellerOrderId,
      orderId: row.orderId,
      reference: row.reference,
      sellerId: row.sellerId,
      storeName: row.storeName,
      accountId: row.accountId,
      customer:
        row.customer === null
          ? null
          : { displayName: row.customer.displayName, email: row.customer.email },
      paidAt: row.paidAt.toString(),
      deliveryMethod: row.deliveryMethod,
      deliveryWindow:
        row.deliveryWindow === null
          ? null
          : { start: row.deliveryWindow.start.toString(), end: row.deliveryWindow.end.toString() },
      stage: row.stage,
      fulfilment: row.fulfilment,
      acceptedAt: instant(row.acceptedAt),
      acceptBy: instant(row.acceptBy),
      readyAt: instant(row.readyAt),
      cancelledAt: instant(row.cancelledAt),
      cancelKind: row.cancelKind,
      rejectReason: row.rejectReason,
      shippedAt: instant(row.shippedAt),
      deliveredAt: instant(row.deliveredAt),
      carrier: row.carrier,
      trackingRef: row.trackingRef,
      fleet: row.fleet,
      deliveryAttention: row.deliveryAttention,
      costOverCap: row.costOverCap,
      carrierProgress:
        row.carrierProgress === null
          ? null
          : {
              progress: row.carrierProgress.progress,
              carrierStatus: row.carrierProgress.carrierStatus,
              updatedAt: row.carrierProgress.updatedAt.toString(),
              proofOfDelivery: row.carrierProgress.proofOfDelivery,
              delay:
                row.carrierProgress.delay === null
                  ? null
                  : deliveryDelayBody(row.carrierProgress.delay),
              fleet: row.carrierProgress.fleet,
            },
      collectBy: instant(row.collectBy),
      shipping: moneyBody(row.shipping),
      total: moneyBody(row.total),
      refunded: moneyBody(row.refunded),
      actions: [...row.actions],
    })),
    counts: { ...page.counts },
    total: page.total,
    page: page.page,
    pageSize: page.pageSize,
    nextCursor: page.nextCursor,
    searchCapped: page.searchCapped,
    searchScope: page.searchScope,
    carrierProgressAvailable: page.carrierProgressAvailable,
  };
}
