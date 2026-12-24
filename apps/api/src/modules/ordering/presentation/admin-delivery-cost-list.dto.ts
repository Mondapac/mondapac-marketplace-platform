import { ApiProperty } from '@nestjs/swagger';
import {
  DELIVERY_COST_ROW_ACTIONS,
  DELIVERY_NET_STATUSES,
  type DeliveryCostPage,
} from '../domain/admin-delivery-cost-list';
import { SHIPMENT_STAGES } from '../domain/fulfilment-stage';
import { moneyBody } from './http-answers';
import { MoneyView, OrderCustomerBody } from './orders.dto';

// The answer of GET /ordering/admin/delivery-costs: ids, codes, minor-unit strings and instants,
// plus the store name and (for an admin who may see customers) the customer's name and email.
// Never the delivery address.

export class DeliveryCostExtraBody {
  @ApiProperty({
    type: String,
    nullable: true,
    description:
      "The fleet that took over the booking when it was not the one the buyer was charged for (shipping's code); null when the charged fleet kept it.",
  })
  fallbackFleet!: string | null;
  @ApiProperty({
    type: MoneyView,
    nullable: true,
    description: "The fallback fleet's price; null with no fallback or when it could not be read.",
  })
  bookedPrice!: MoneyView | null;
  @ApiProperty({
    type: MoneyView,
    nullable: true,
    description:
      'What the platform absorbed in the fallback (the booked price less the quote, never below zero).',
  })
  absorbed!: MoneyView | null;
  @ApiProperty({
    type: Number,
    nullable: true,
    description: "The Market's cap at the time of the fallback, in minor units.",
  })
  capMinor!: number | null;
  @ApiProperty({
    description: 'The fallback passed the cap, or its price could not be read: an admin looks.',
  })
  overCap!: boolean;
  @ApiProperty({
    type: MoneyView,
    nullable: true,
    description: 'The fees fleets charged the platform (cancel, waiting, return, other).',
  })
  feesPaid!: MoneyView | null;
}

export class DeliveryCostRowBody {
  @ApiProperty({ format: 'uuid' }) sellerOrderId!: string;
  @ApiProperty({ format: 'uuid' }) orderId!: string;
  @ApiProperty({ example: 'MP-7K3D-9QXA-2' }) reference!: string;
  @ApiProperty({ format: 'uuid' }) sellerId!: string;
  @ApiProperty({
    type: String,
    nullable: true,
    description: "The store's public name; seller text, escape it.",
  })
  storeName!: string | null;
  @ApiProperty({ format: 'uuid' }) accountId!: string;
  @ApiProperty({
    type: OrderCustomerBody,
    nullable: true,
    description:
      'Null without identity.customer-account.view or when the lookup failed. Personal data.',
  })
  customer!: OrderCustomerBody | null;
  @ApiProperty({ format: 'date-time' }) paidAt!: string;
  @ApiProperty({ enum: ['instant', 'same_day', 'scheduled'] }) deliveryMethod!: string;
  @ApiProperty({ enum: SHIPMENT_STAGES }) stage!: string;
  @ApiProperty({ description: "The fleet quoted at placement (shipping's code)." })
  fleet!: string;
  @ApiProperty({
    type: MoneyView,
    nullable: true,
    description:
      "The fleet's price at placement (the quote). Null without shipping.carrier-delivery.view (`costsAvailable` false).",
  })
  fleetPrice!: MoneyView | null;
  @ApiProperty({
    type: MoneyView,
    nullable: true,
    description:
      "The platform's margin on top of the quote. Null without shipping.carrier-delivery.view (`costsAvailable` false).",
  })
  margin!: MoneyView | null;
  @ApiProperty({
    type: MoneyView,
    description:
      'What the buyer paid for delivery, tax included: the delivery price less free delivery and less the delivery part of the refunds that succeeded.',
  })
  buyerPaid!: MoneyView;
  @ApiProperty({
    description:
      "Ordering's own Cost over cap flag: the fallback cost passed the cap and the seller order is still open.",
  })
  costOverCap!: boolean;
  @ApiProperty({
    type: DeliveryCostExtraBody,
    nullable: true,
    description:
      'What the platform paid fleets beyond the quote (shipping). Null when `costsAvailable` is false.',
  })
  extra!: DeliveryCostExtraBody | null;
  @ApiProperty({
    type: MoneyView,
    nullable: true,
    description:
      'What the buyer paid less what the courier cost (the booked fleet and its fees), before tax is worked out; negative when the platform lost money. Null unless `netStatus` is known.',
  })
  net!: MoneyView | null;
  @ApiProperty({
    type: String,
    nullable: true,
    enum: DELIVERY_NET_STATUSES,
    description:
      'Why there is a net or none: known; waiting (no courier booked yet); not-counted (closed before a courier was booked); unknown (the cost of the courier cannot be told). Null when `costsAvailable` is false.',
  })
  netStatus!: string | null;
  @ApiProperty({
    enum: DELIVERY_COST_ROW_ACTIONS,
    isArray: true,
    description: "The row's Actions menu, as the server allows it for this caller and row.",
  })
  actions!: string[];
}

export class DeliveryCostCountsBody {
  @ApiProperty({ description: 'Every paid seller order with a courier quote.' }) all!: number;
  @ApiProperty({ description: 'Open ones flagged Cost over cap.' }) costOverCap!: number;
  @ApiProperty({ description: 'Not delivered, cancelled or refunded in full yet.' })
  inProgress!: number;
  @ApiProperty() delivered!: number;
  @ApiProperty({ description: 'Cancelled, or refunded in full, before shipping.' })
  cancelled!: number;
}

export class DeliveryCostPageBody {
  @ApiProperty({ type: [DeliveryCostRowBody] }) deliveryCosts!: DeliveryCostRowBody[];
  @ApiProperty({ type: DeliveryCostCountsBody }) counts!: DeliveryCostCountsBody;
  @ApiProperty({ type: Number, nullable: true }) total!: number | null;
  @ApiProperty({ type: Number, nullable: true }) page!: number | null;
  @ApiProperty() pageSize!: number;
  @ApiProperty({ type: String, nullable: true }) nextCursor!: string | null;
  @ApiProperty({
    description: 'True when `search` matched more than 200 customers or stores.',
  })
  searchCapped!: boolean;
  @ApiProperty({
    type: String,
    nullable: true,
    enum: ['customers-and-stores', 'stores'],
  })
  searchScope!: 'customers-and-stores' | 'stores' | null;
  @ApiProperty({
    description:
      'False when shipping\'s side (fallback, fees, net) could not be read for this page (no `shipping.carrier-delivery.view`, or shipping failed): every `extra` and `net` is null and means "not available".',
  })
  costsAvailable!: boolean;
}

const money = (value: Parameters<typeof moneyBody>[0] | null) =>
  value === null ? null : moneyBody(value);

export function deliveryCostPageBody(page: DeliveryCostPage): DeliveryCostPageBody {
  return {
    deliveryCosts: page.rows.map((row) => ({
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
      stage: row.stage,
      fleet: row.fleet,
      fleetPrice: money(row.fleetPrice),
      margin: money(row.margin),
      buyerPaid: moneyBody(row.buyerPaid),
      costOverCap: row.costOverCap,
      extra:
        row.extra === null
          ? null
          : {
              fallbackFleet: row.extra.fallbackFleet,
              bookedPrice: money(row.extra.bookedPrice),
              absorbed: money(row.extra.absorbed),
              capMinor: row.extra.capMinor,
              overCap: row.extra.overCap,
              feesPaid: money(row.extra.feesPaid),
            },
      net: money(row.net),
      netStatus: row.netStatus,
      actions: [...row.actions],
    })),
    counts: { ...page.counts },
    total: page.total,
    page: page.page,
    pageSize: page.pageSize,
    nextCursor: page.nextCursor,
    searchCapped: page.searchCapped,
    searchScope: page.searchScope,
    costsAvailable: page.costsAvailable,
  };
}
