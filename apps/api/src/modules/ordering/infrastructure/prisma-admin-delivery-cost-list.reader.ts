import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { AdminDeliveryCostListReader } from '../application/ports/admin-delivery-cost-list.reader';
import type {
  DeliveryCostCursor,
  DeliveryCostFilter,
  DeliveryCostRecord,
  DeliveryCostSort,
  DeliveryCostTab,
  DeliveryCostTabCounts,
} from '../domain/admin-delivery-cost-list';
import type { DeliveryAttention, DeliveryMethod } from '../domain/delivery-method';
import type { Fulfilment } from '../domain/order';
import { formatSellerOrderReference, type OrderReferenceCode } from '../domain/order-reference';
import { costOverCapWhere, stageWhere } from './fulfilment-stage-where';
import { sellerOrderReferenceWhere } from './order-reference-where';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());
const orNull = (date: Date | null) => (date === null ? null : toInstant(date));

const SELECT = {
  id: true,
  orderId: true,
  sellerId: true,
  paidAt: true,
  deliveryMethod: true,
  fulfilment: true,
  acceptedAt: true,
  readyAt: true,
  cancelledAt: true,
  deliveredAt: true,
  deliveryQuoteFleet: true,
  deliveryQuoteAmount: true,
  deliveryMarginAmount: true,
  fallbackOverCapAt: true,
  refundedInFull: true,
  shippingAmount: true,
  shippingDiscountAmount: true,
  shippingTaxAmount: true,
  shippingTaxInclusive: true,
  totalAmount: true,
  refundedAmount: true,
  position: true,
  courierBookedAt: true,
  deliveryAttention: true,
  // Only money that went back: a pending refund may still fail.
  refunds: { where: { state: 'succeeded' }, select: { shippingGrossAmount: true } },
  order: { select: { accountId: true, currency: true, reference: true } },
} as const;

const range = (from: Temporal.Instant | null, to: Temporal.Instant | null) => ({
  ...(from === null ? {} : { gte: toDate(from) }),
  ...(to === null ? {} : { lt: toDate(to) }),
});

/**
 * The population: paid seller orders that carry a courier quote (a pickup, and an order placed
 * before quotes were kept, have none; a CHECK keeps the quote columns all set or all null).
 */
const quoted = (market: MarketContext) => ({
  marketId: market.marketId,
  paidAt: { not: null },
  deliveryQuoteFleet: { not: null },
});

/** A part that is not closed: still to ship (not cancelled, not refunded in full) or shipped. */
const IN_PROGRESS = {
  OR: [
    { fulfilment: 'shipped' },
    { fulfilment: 'to-ship', cancelledAt: null, refundedInFull: false },
  ],
};

/** The WHERE of one tab. */
export function tabWhere(tab: DeliveryCostTab): object {
  switch (tab) {
    case 'cost-over-cap':
      return costOverCapWhere;
    case 'in-progress':
      return IN_PROGRESS;
    case 'delivered':
      return stageWhere('delivered');
    case 'cancelled':
      return { OR: [stageWhere('cancelled'), stageWhere('refunded')] };
    default:
      return {};
  }
}

function where(market: MarketContext, filter: DeliveryCostFilter) {
  const and: object[] = [tabWhere(filter.tab)];
  if (filter.ids !== null) and.push({ id: { in: [...filter.ids] } });
  if (filter.reference !== null) {
    and.push({ OR: [{ id: filter.reference }, { orderId: filter.reference }] });
  }
  if (filter.orderReference !== null) and.push(sellerOrderReferenceWhere(filter.orderReference));
  if (filter.parties !== null) {
    and.push({
      OR: [
        { sellerId: { in: [...filter.parties.sellerIds] } },
        {
          order: {
            marketId: market.marketId,
            accountId: { in: [...filter.parties.accountIds] },
          },
        },
      ],
    });
  }
  return {
    ...quoted(market),
    paidAt: { not: null, ...range(filter.paidFrom, filter.paidTo) },
    ...(filter.deliveryMethod === null ? {} : { deliveryMethod: filter.deliveryMethod }),
    ...(filter.fleet === null ? {} : { deliveryQuoteFleet: filter.fleet }),
    ...(filter.sellerId === null ? {} : { sellerId: filter.sellerId }),
    AND: and,
  };
}

function orderBy(sort: DeliveryCostSort) {
  const tie = { id: sort.direction };
  switch (sort.key) {
    case 'fleet-price':
      return [{ deliveryQuoteAmount: sort.direction }, tie];
    case 'margin':
      return [{ deliveryMarginAmount: sort.direction }, tie];
    default:
      return [{ paidAt: sort.direction }, tie];
  }
}

/**
 * What the buyer paid for delivery, tax included: the delivery price less the free delivery (always
 * the platform's money) and the delivery part of the refunds that succeeded.
 */
function buyerPaidOf(row: {
  shippingAmount: bigint;
  shippingTaxAmount: bigint | null;
  shippingTaxInclusive: boolean | null;
  shippingDiscountAmount: bigint;
  refunds: readonly { shippingGrossAmount: bigint }[];
}): bigint {
  const price =
    row.shippingTaxInclusive === false && row.shippingTaxAmount !== null
      ? row.shippingAmount + row.shippingTaxAmount
      : row.shippingAmount;
  return row.refunds.reduce(
    (paid, refund) => paid - refund.shippingGrossAmount,
    price - row.shippingDiscountAmount,
  );
}

/** The admin Delivery costs list over `ordering.seller_orders`, their orders and their refunds. */
export class PrismaAdminDeliveryCostListReader implements AdminDeliveryCostListReader {
  constructor(private readonly prisma: PrismaService) {}

  async page(
    market: MarketContext,
    filter: DeliveryCostFilter,
    sort: DeliveryCostSort,
    offset: number,
    limit: number,
    after: DeliveryCostCursor | null = null,
  ): Promise<readonly DeliveryCostRecord[]> {
    const base = where(market, filter);
    const rows = await this.prisma.tx(market).orderingSellerOrder.findMany({
      where:
        after === null
          ? base
          : {
              ...base,
              AND: [
                ...base.AND,
                { paidAt: { lte: toDate(after.paidAt) } },
                {
                  OR: [
                    { paidAt: { lt: toDate(after.paidAt) } },
                    { paidAt: toDate(after.paidAt), id: { lt: after.sellerOrderId } },
                  ],
                },
              ],
            },
      select: SELECT,
      orderBy: orderBy(sort),
      skip: offset,
      take: limit,
    });
    return rows.map((row) => {
      const currency = row.order.currency;
      if (
        row.paidAt === null ||
        row.deliveryQuoteFleet === null ||
        row.deliveryQuoteAmount === null ||
        row.deliveryMarginAmount === null
      ) {
        // The WHERE and the quote CHECK keep paid, quoted seller orders only.
        throw new Error('ordering: a delivery cost row without its payment time or quote');
      }
      return {
        sellerOrderId: row.id as Id<'SellerOrder'>,
        orderId: row.orderId as Id<'Order'>,
        reference: formatSellerOrderReference(
          row.order.reference as OrderReferenceCode,
          row.position,
        ),
        sellerId: row.sellerId as Id<'Seller'>,
        accountId: row.order.accountId as Id<'Account'>,
        paidAt: toInstant(row.paidAt),
        deliveryMethod: row.deliveryMethod as DeliveryMethod,
        fulfilment: row.fulfilment as Fulfilment,
        acceptedAt: orNull(row.acceptedAt),
        readyAt: orNull(row.readyAt),
        cancelledAt: orNull(row.cancelledAt),
        deliveredAt: orNull(row.deliveredAt),
        fleet: row.deliveryQuoteFleet,
        fleetPrice: { amount: row.deliveryQuoteAmount, currency },
        margin: { amount: row.deliveryMarginAmount, currency },
        buyerPaid: { amount: buyerPaidOf(row), currency },
        total: { amount: row.totalAmount, currency },
        refunded: { amount: row.refundedAmount, currency },
        courierBooked: row.courierBookedAt !== null,
        deliveryAttention: row.deliveryAttention as DeliveryAttention | null,
        costOverCap:
          row.fallbackOverCapAt !== null &&
          row.fulfilment !== 'delivered' &&
          row.cancelledAt === null &&
          !row.refundedInFull,
      };
    });
  }

  count(market: MarketContext, filter: DeliveryCostFilter): Promise<number> {
    return this.prisma.tx(market).orderingSellerOrder.count({ where: where(market, filter) });
  }

  async countByTab(market: MarketContext): Promise<DeliveryCostTabCounts> {
    const tx = this.prisma.tx(market);
    const base = quoted(market);
    const count = (tab: DeliveryCostTab) =>
      tx.orderingSellerOrder.count({ where: { ...base, AND: [tabWhere(tab)] } });
    const [all, costOverCap, inProgress, delivered, cancelled] = await Promise.all([
      count('all'),
      count('cost-over-cap'),
      count('in-progress'),
      count('delivered'),
      count('cancelled'),
    ]);
    return { all, costOverCap, inProgress, delivered, cancelled };
  }
}
