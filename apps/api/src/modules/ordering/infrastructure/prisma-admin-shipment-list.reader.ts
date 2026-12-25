import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { AdminShipmentListReader } from '../application/ports/admin-shipment-list.reader';
import {
  COURIER_TABS,
  PICKUP_TABS,
  type ShipmentCursor,
  type ShipmentListFilter,
  type ShipmentListRecord,
  type ShipmentSort,
  type ShipmentStage,
  type ShipmentStageCounts,
} from '../domain/admin-shipment-list';
import {
  attentionWhere,
  type DeliveryAttention,
  type DeliveryMethod,
} from '../domain/delivery-method';
import type { CancelKind, Fulfilment, RejectReason } from '../domain/order';
import { formatSellerOrderReference, type OrderReferenceCode } from '../domain/order-reference';
import type { OrderFilter } from '../application/ports/order.repository';
import { costOverCapWhere, courierWhere, pickupWhere, stageWhere } from './fulfilment-stage-where';
import { filterWhere as orderWhere } from './prisma-order.repository';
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
  deliveryWindowStart: true,
  deliveryWindowEnd: true,
  fulfilment: true,
  acceptedAt: true,
  acceptBy: true,
  readyAt: true,
  collectDeadlineAt: true,
  cancelledAt: true,
  cancelKind: true,
  rejectReason: true,
  autoCancelApplies: true,
  shippedAt: true,
  deliveredAt: true,
  carrier: true,
  trackingRef: true,
  deliveryQuoteFleet: true,
  deliveryAttention: true,
  fallbackOverCapAt: true,
  refundedInFull: true,
  shippingAmount: true,
  shippingTaxAmount: true,
  shippingTaxInclusive: true,
  totalAmount: true,
  refundedAmount: true,
  position: true,
  order: { select: { accountId: true, currency: true, reference: true } },
} as const;

const range = (from: Temporal.Instant | null, to: Temporal.Instant | null) => ({
  ...(from === null ? {} : { gte: toDate(from) }),
  ...(to === null ? {} : { lt: toDate(to) }),
});

/**
 * The paid seller orders of the Market: `paid_at` is set exactly when the order is confirmed,
 * so the list reads `ordering.seller_orders` alone, over its paid-at partial index.
 */
const paid = (market: MarketContext) => ({ marketId: market.marketId, paidAt: { not: null } });

/** The WHERE of a filter. Only a customer search joins the order (for its account). */
function where(
  market: MarketContext,
  filter: ShipmentListFilter,
  orders: OrderFilter | null = null,
) {
  const and: object[] = [];
  // The parts export of the Orders list: only the parts of the orders that list's filter keeps.
  if (orders !== null) and.push({ order: orderWhere(market, orders) });
  if (filter.ids !== null) and.push({ id: { in: [...filter.ids] } });
  if (filter.stage !== null) and.push(stageWhere(filter.stage));
  if (filter.reference !== null) {
    and.push({ OR: [{ id: filter.reference }, { orderId: filter.reference }] });
  }
  if (filter.orderReference != null) and.push(sellerOrderReferenceWhere(filter.orderReference));
  if (filter.cancelKind !== null) and.push({ cancelKind: filter.cancelKind });
  if (filter.costOverCap === true) and.push(costOverCapWhere);
  if (filter.courier != null) and.push(courierWhere(filter.courier));
  if (filter.pickup != null) and.push(pickupWhere(filter.pickup));
  if (filter.attention !== null) {
    and.push(attentionWhere(filter.attention));
  }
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
  if (filter.shippedFrom !== null || filter.shippedTo !== null) {
    and.push({ shippedAt: range(filter.shippedFrom, filter.shippedTo) });
  }
  return {
    marketId: market.marketId,
    paidAt: {
      not: null,
      ...range(filter.paidFrom, filter.paidTo),
    },
    ...(filter.trackingRef === null ? {} : { trackingRef: filter.trackingRef }),
    ...(filter.deliveryMethod === null ? {} : { deliveryMethod: filter.deliveryMethod }),
    ...(filter.fleet === null ? {} : { deliveryQuoteFleet: filter.fleet }),
    ...(filter.sellerId === null ? {} : { sellerId: filter.sellerId }),
    AND: and,
  };
}

function orderBy(sort: ShipmentSort) {
  const tie = { id: sort.direction };
  const last = (field: 'shippedAt' | 'deliveredAt' | 'acceptBy' | 'readyAt') => ({
    [field]: { sort: sort.direction, nulls: 'last' as const },
  });
  switch (sort.key) {
    case 'total':
      return [{ totalAmount: sort.direction }, tie];
    case 'shipped':
      // Not shipped yet: no time, so last either way.
      return [last('shippedAt'), tie];
    case 'delivered':
      return [last('deliveredAt'), tie];
    case 'ready':
      // Not ready yet: last either way.
      return [last('readyAt'), tie];
    case 'accept-by':
      // No deadline (the step is off, or answered on an older order): last either way.
      return [last('acceptBy'), tie];
    default:
      return [{ paidAt: sort.direction }, tie];
  }
}

/**
 * What the buyer paid for delivery, tax included: the fee, plus its recorded tax when the price
 * excluded it (ADR-0039). A fee placed before its tax was recorded is shown as stored.
 */
function shippingGross(row: {
  shippingAmount: bigint;
  shippingTaxAmount: bigint | null;
  shippingTaxInclusive: boolean | null;
}): bigint {
  return row.shippingTaxInclusive === false && row.shippingTaxAmount !== null
    ? row.shippingAmount + row.shippingTaxAmount
    : row.shippingAmount;
}

/** The admin Shipments list over `ordering.seller_orders` and their orders. */
export class PrismaAdminShipmentListReader implements AdminShipmentListReader {
  constructor(private readonly prisma: PrismaService) {}

  async page(
    market: MarketContext,
    filter: ShipmentListFilter,
    sort: ShipmentSort,
    offset: number,
    limit: number,
    after: ShipmentCursor | null = null,
    orders: OrderFilter | null = null,
  ): Promise<readonly ShipmentListRecord[]> {
    const base = where(market, filter, orders);
    const rows = await this.prisma.tx(market).orderingSellerOrder.findMany({
      where:
        after === null
          ? base
          : {
              ...base,
              AND: [
                ...base.AND,
                // The plain bound lets the index start at the cursor; the OR keeps the tie order.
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
      if (row.paidAt === null) {
        // The WHERE keeps paid seller orders only.
        throw new Error('ordering: a paid seller order without its payment time');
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
        deliveryWindow:
          row.deliveryWindowStart === null || row.deliveryWindowEnd === null
            ? null
            : { start: toInstant(row.deliveryWindowStart), end: toInstant(row.deliveryWindowEnd) },
        fulfilment: row.fulfilment as Fulfilment,
        acceptedAt: orNull(row.acceptedAt),
        acceptBy: orNull(row.acceptBy),
        readyAt: orNull(row.readyAt),
        collectDeadlineAt: orNull(row.collectDeadlineAt),
        cancelledAt: orNull(row.cancelledAt),
        cancelKind: row.cancelKind as CancelKind | null,
        rejectReason: row.rejectReason as RejectReason | null,
        autoCancelApplies: row.autoCancelApplies,
        shippedAt: orNull(row.shippedAt),
        deliveredAt: orNull(row.deliveredAt),
        carrier: row.carrier,
        trackingRef: row.trackingRef,
        fleet: row.deliveryQuoteFleet,
        deliveryAttention: row.deliveryAttention as DeliveryAttention | null,
        costOverCap:
          row.fallbackOverCapAt !== null &&
          row.fulfilment !== 'delivered' &&
          row.cancelledAt === null &&
          !row.refundedInFull,
        shipping: { amount: shippingGross(row), currency },
        total: { amount: row.totalAmount, currency },
        refunded: { amount: row.refundedAmount, currency },
      };
    });
  }

  count(
    market: MarketContext,
    filter: ShipmentListFilter,
    orders: OrderFilter | null = null,
  ): Promise<number> {
    return this.prisma
      .tx(market)
      .orderingSellerOrder.count({ where: where(market, filter, orders) });
  }

  /**
   * The tab counts: one pass over the paid seller orders grouped by fulfilment and attention, and
   * one count of each to-ship stage within the small to-ship set (over the to-ship partial index).
   */
  async countByStage(market: MarketContext): Promise<ShipmentStageCounts> {
    const tx = this.prisma.tx(market);
    const base = paid(market);
    const stage = (name: ShipmentStage) =>
      tx.orderingSellerOrder.count({ where: { ...base, ...stageWhere(name) } });
    const [
      groups,
      attention,
      costOverCap,
      awaitingAcceptance,
      toPrepare,
      ready,
      cancelled,
      refunded,
      pickupWaiting,
      courier,
      pickup,
    ] = await Promise.all([
      tx.orderingSellerOrder.groupBy({
        by: ['fulfilment'],
        where: base,
        _count: { _all: true },
      }),
      tx.orderingSellerOrder.count({ where: { ...base, ...attentionWhere('any') } }),
      tx.orderingSellerOrder.count({ where: { ...base, ...costOverCapWhere } }),
      stage('awaiting-acceptance'),
      stage('to-prepare'),
      stage('ready'),
      stage('cancelled'),
      stage('refunded'),
      // Over the pickup ready partial index (seller_orders_market_id_pickup_ready_open_idx).
      tx.orderingSellerOrder.count({
        where: { ...base, ...stageWhere('ready'), deliveryMethod: 'pickup' },
      }),
      Promise.all(
        COURIER_TABS.map((tab) =>
          tx.orderingSellerOrder.count({ where: { ...base, ...courierWhere(tab) } }),
        ),
      ),
      Promise.all(
        PICKUP_TABS.map((tab) =>
          tx.orderingSellerOrder.count({ where: { ...base, ...pickupWhere(tab) } }),
        ),
      ),
    ]);
    const sum = (keep: (group: (typeof groups)[number]) => boolean) =>
      groups.filter(keep).reduce((n, group) => n + group._count._all, 0);
    return {
      awaitingAcceptance,
      toPrepare,
      ready,
      shipped: sum((group) => group.fulfilment === 'shipped'),
      delivered: sum((group) => group.fulfilment === 'delivered'),
      cancelled,
      refunded,
      pickupWaiting,
      attention,
      costOverCap,
      courier: Object.fromEntries(
        COURIER_TABS.map((tab, index) => [tab, courier[index] ?? 0]),
      ) as ShipmentStageCounts['courier'],
      pickup: Object.fromEntries(
        PICKUP_TABS.map((tab, index) => [tab, pickup[index] ?? 0]),
      ) as ShipmentStageCounts['pickup'],
    };
  }
}
