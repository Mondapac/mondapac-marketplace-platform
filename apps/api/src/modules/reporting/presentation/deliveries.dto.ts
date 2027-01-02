import { ApiProperty } from '@nestjs/swagger';
import type { Money } from '@mondapac/shared-kernel';
import type { DeliveryListPage } from '../application/use-cases/list-deliveries.use-case';
import { COURIER_PRICE_SOURCES, DELIVERY_COST_STATUSES } from '../domain/delivery-cost';
import { DELIVERY_LIST_METHODS, TAB_STAGES } from '../domain/delivery-list';
import { DeliveryHistoryBody } from './delivery-report.dto';

// The body of `GET reporting/admin/deliveries`: ids, codes, instants and money as minor units, tax
// included, plus the names their owners gave. Never an address.

export class DeliveryMoneyBody {
  @ApiProperty({ description: 'Minor units as a decimal string; negative for a loss.' })
  amount!: string;
  @ApiProperty({ description: 'ISO 4217.' }) currency!: string;
}

const optionalMoney = (description: string) => ({
  type: DeliveryMoneyBody,
  nullable: true,
  description,
});

export class DeliveryCustomerBody {
  @ApiProperty({ type: String, nullable: true }) displayName!: string | null;
  @ApiProperty() email!: string;
}

export class DeliveryFallbackBody {
  @ApiProperty() fleet!: string;
  @ApiProperty(optionalMoney('Null when it could not be read.')) price!: DeliveryMoneyBody | null;
  @ApiProperty(optionalMoney('What the price is above the quote, never below zero.'))
  absorbed!: DeliveryMoneyBody | null;
}

export class DeliveryItemCostsBody {
  @ApiProperty({
    enum: DELIVERY_COST_STATUSES,
    description: 'Only `confirmed` and `estimate` have a courier cost and a result.',
  })
  status!: string;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'The courier that has, or last had, the delivery; else the quoted one.',
  })
  courier!: string | null;
  @ApiProperty(optionalMoney("The fleet's quote at placement; null on an order older than quotes."))
  fleetPrice!: DeliveryMoneyBody | null;
  @ApiProperty(optionalMoney("The platform's margin on top of the quote."))
  margin!: DeliveryMoneyBody | null;
  @ApiProperty({
    type: DeliveryFallbackBody,
    nullable: true,
    description: 'The courier booked instead of the quoted one; null without one.',
  })
  fallback!: DeliveryFallbackBody | null;
  @ApiProperty({ type: DeliveryMoneyBody, description: 'Waiting, return and cancel fees.' })
  fees!: DeliveryMoneyBody;
  @ApiProperty({
    type: DeliveryMoneyBody,
    description: 'Delivery money an old order credited to the store by mistake.',
  })
  creditedByMistake!: DeliveryMoneyBody;
  @ApiProperty(
    optionalMoney('Billed on a confirmed courier invoice, else the estimate. Null: not known.'),
  )
  courierPrice!: DeliveryMoneyBody | null;
  @ApiProperty({
    type: String,
    nullable: true,
    enum: COURIER_PRICE_SOURCES,
    description:
      'Which price it is: a confirmed invoice, what the courier says it charged, the booked price of another courier, or the quote.',
  })
  priceSource!: string | null;
  @ApiProperty({
    type: DeliveryMoneyBody,
    description:
      'Adjustments, credits and a replaced courier, as invoiced or as the courier charged; negative: money back.',
  })
  otherInvoiceCharges!: DeliveryMoneyBody;
  @ApiProperty(
    optionalMoney('courierPrice plus fees plus otherInvoiceCharges. Null: not known, never 0.'),
  )
  courierCost!: DeliveryMoneyBody | null;
  @ApiProperty(
    optionalMoney(
      'Buyer paid less courier cost less what was credited by mistake: a gross margin before tax.',
    ),
  )
  result!: DeliveryMoneyBody | null;
  @ApiProperty({
    type: Boolean,
    nullable: true,
    description: 'The booked courier passed the cost cap, also after the delivery closed.',
  })
  wentOverCap!: boolean | null;
}

export class DeliveryItemBody {
  @ApiProperty({ format: 'uuid' }) sellerOrderId!: string;
  @ApiProperty({ format: 'uuid' }) orderId!: string;
  @ApiProperty({ type: String, nullable: true, example: 'MP-7K3D-9QXA-2' })
  reference!: string | null;
  @ApiProperty({ format: 'uuid' }) sellerId!: string;
  @ApiProperty({ type: String, nullable: true, description: 'Seller text; escape it.' })
  storeName!: string | null;
  @ApiProperty({ type: String, format: 'uuid', nullable: true }) accountId!: string | null;
  @ApiProperty({
    type: DeliveryCustomerBody,
    nullable: true,
    description: 'Null without identity.customer-account.view or without an answer. Personal data.',
  })
  customer!: DeliveryCustomerBody | null;
  @ApiProperty({ format: 'date-time' }) paidAt!: string;
  @ApiProperty({ enum: DELIVERY_LIST_METHODS }) deliveryMethod!: string;
  @ApiProperty({ type: String, nullable: true, description: 'Region code of the drop-off.' })
  state!: string | null;
  @ApiProperty({ enum: Object.values(TAB_STAGES).flat() }) stage!: string;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'The fleet quoted at placement; null on an order older than quotes.',
  })
  fleet!: string | null;
  @ApiProperty({ type: DeliveryMoneyBody, description: 'Before free delivery and refunds.' })
  deliveryPrice!: DeliveryMoneyBody;
  @ApiProperty({ type: DeliveryMoneyBody }) freeDelivery!: DeliveryMoneyBody;
  @ApiProperty({
    type: String,
    nullable: true,
    enum: ['threshold', 'offer', 'both'],
    description: 'Null without a discount, or on an order older than the reason.',
  })
  freeDeliveryReason!: string | null;
  @ApiProperty({ type: DeliveryMoneyBody, description: 'The delivery part of succeeded refunds.' })
  refunded!: DeliveryMoneyBody;
  @ApiProperty({ type: DeliveryMoneyBody, description: 'After free delivery and refunds.' })
  buyerPaid!: DeliveryMoneyBody;
  @ApiProperty({
    type: Boolean,
    nullable: true,
    description: 'The booked courier passed the cost cap and the delivery is still open.',
  })
  costOverCap!: boolean | null;
  @ApiProperty({
    type: DeliveryItemCostsBody,
    nullable: true,
    description: 'Null without shipping.carrier-delivery.view (`costsAvailable` false).',
  })
  costs!: DeliveryItemCostsBody | null;
  @ApiProperty({ enum: ['view-order'], isArray: true, description: "The row's Actions menu." })
  actions!: string[];
}

export class DeliveryTabCountsBody {
  @ApiProperty() all!: number;
  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'Result below zero. Null without shipping.carrier-delivery.view.',
  })
  loss!: number | null;
  @ApiProperty({ type: Number, nullable: true, description: 'Null when it could not be read.' })
  costOverCap!: number | null;
  @ApiProperty() inProgress!: number;
  @ApiProperty() delivered!: number;
  @ApiProperty({ description: 'Cancelled, or refunded in full, before shipping.' })
  cancelled!: number;
}

export class DeliveriesPageBody {
  @ApiProperty({ type: [DeliveryItemBody] }) deliveries!: DeliveryItemBody[];
  @ApiProperty({ type: DeliveryTabCountsBody, description: 'Of the tabs without any filter.' })
  counts!: DeliveryTabCountsBody;
  @ApiProperty({ type: Number, nullable: true }) total!: number | null;
  @ApiProperty({ type: Number, nullable: true }) page!: number | null;
  @ApiProperty() pageSize!: number;
  @ApiProperty({ type: String, nullable: true }) nextCursor!: string | null;
  @ApiProperty({ description: '`search` matched more than one answer holds: narrow it.' })
  searchCapped!: boolean;
  @ApiProperty({ type: String, nullable: true, enum: ['customers-and-stores', 'stores'] })
  searchScope!: string | null;
  @ApiProperty({ description: 'False: every `costs` is null and means "not available".' })
  costsAvailable!: boolean;
  @ApiProperty({
    type: [String],
    description: "The Market's region codes, for the `state` filter.",
  })
  states!: string[];
  @ApiProperty({ type: DeliveryHistoryBody }) history!: DeliveryHistoryBody;
}

const money = ({ amount, currency }: Money): DeliveryMoneyBody => ({
  amount: amount.toString(),
  currency,
});
const orNull = (value: Money | null) => (value === null ? null : money(value));

export function deliveriesPageBody({
  rows,
  states,
  ...page
}: DeliveryListPage): DeliveriesPageBody {
  return {
    deliveries: rows.map(({ costs, ...row }) => ({
      ...row,
      paidAt: row.paidAt.toString(),
      deliveryPrice: money(row.deliveryPrice),
      freeDelivery: money(row.freeDelivery),
      refunded: money(row.refunded),
      buyerPaid: money(row.buyerPaid),
      costs:
        costs === null
          ? null
          : {
              ...costs,
              fleetPrice: orNull(costs.fleetPrice),
              margin: orNull(costs.margin),
              fallback:
                costs.fallback === null
                  ? null
                  : {
                      fleet: costs.fallback.fleet,
                      price: orNull(costs.fallback.price),
                      absorbed: orNull(costs.fallback.absorbed),
                    },
              fees: money(costs.fees),
              creditedByMistake: money(costs.creditedByMistake),
              courierPrice: orNull(costs.courierPrice),
              otherInvoiceCharges: money(costs.otherInvoiceCharges),
              courierCost: orNull(costs.courierCost),
              result: orNull(costs.result),
            },
      actions: ['view-order'],
    })),
    ...page,
    states: [...states],
  };
}
