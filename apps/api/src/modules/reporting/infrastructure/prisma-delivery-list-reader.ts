import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  DeliveryListReader,
  DeliveryListScope,
} from '../application/ports/delivery-list-reader';
import {
  TOLD_COST_STATUSES,
  type CourierPriceSource,
  type DeliveryStage,
  type FreeDeliveryReason,
} from '../domain/delivery-cost';
import {
  NOT_RECORDED,
  TAB_STAGES,
  type DeliveryCursor,
  type DeliveryListFilter,
  type DeliveryRecord,
  type DeliverySort,
  type DeliveryTab,
} from '../domain/delivery-list';
import { dateToDay, dayToDate } from './prisma-fact-store';
import { costStatusOf } from './prisma-delivery-report-reader';

const SELECT = {
  sellerOrderId: true,
  orderId: true,
  sellerId: true,
  currency: true,
  paidAt: true,
  paidDay: true,
  deliveryMethod: true,
  deliveryState: true,
  stage: true,
  quotedFleet: true,
  bookedFleet: true,
  priceAmount: true,
  discountAmount: true,
  freeDeliveryReason: true,
  refundedAmount: true,
  buyerPaidAmount: true,
  quoteAmount: true,
  marginAmount: true,
  bookedPriceAmount: true,
  feesAmount: true,
  creditedByMistakeAmount: true,
  costStatus: true,
  courierPriceAmount: true,
  priceSource: true,
  invoiceOtherAmount: true,
  costAmount: true,
  resultAmount: true,
} as const;

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);

/** The WHERE of one tab; "Cost over cap" is a set of ids of its own. */
function tabWhere(tab: DeliveryTab): object {
  if (tab === 'all' || tab === 'cost-over-cap') return {};
  if (tab === 'loss') return { resultAmount: { lt: 0n } };
  return { stage: { in: [...TAB_STAGES[tab]] } };
}

function courierWhere(courier: string): object {
  return courier === NOT_RECORDED
    ? { bookedFleet: null, quotedFleet: null }
    : { OR: [{ bookedFleet: courier }, { bookedFleet: null, quotedFleet: courier }] };
}

const freeDeliveryWhere = (reason: NonNullable<DeliveryListFilter['freeDelivery']>) => ({
  discountAmount: { gt: 0n },
  freeDeliveryReason: reason === NOT_RECORDED ? null : reason,
});

function costStatusWhere(status: DeliveryListFilter['costStatus']): object {
  if (status === null) return {};
  return { costStatus: status === 'known' ? { in: [...TOLD_COST_STATUSES] } : status };
}

const marketWhere = (market: MarketContext, currency: string) => ({
  marketId: market.marketId,
  tenantId: market.tenantId,
  currency,
});

function whereOf(market: MarketContext, { currency, filter }: DeliveryListScope) {
  const and: object[] = [
    tabWhere(filter.tab),
    ...filter.within.map((ids) => ({ sellerOrderId: { in: [...ids] } })),
  ];
  if (filter.id !== null) and.push({ OR: [{ sellerOrderId: filter.id }, { orderId: filter.id }] });
  if (filter.parties !== null) {
    and.push({
      OR: [
        { sellerId: { in: [...filter.parties.sellerIds] } },
        { sellerOrderId: { in: [...filter.parties.sellerOrderIds] } },
      ],
    });
  }
  if (filter.courier !== null) and.push(courierWhere(filter.courier));
  if (filter.freeDelivery !== null) and.push(freeDeliveryWhere(filter.freeDelivery));
  if (filter.from !== null) and.push({ paidDay: { gte: dayToDate(filter.from) } });
  if (filter.to !== null) and.push({ paidDay: { lte: dayToDate(filter.to) } });
  return {
    ...marketWhere(market, currency),
    ...(filter.deliveryMethod === null ? {} : { deliveryMethod: filter.deliveryMethod }),
    ...(filter.fleet === null ? {} : { quotedFleet: filter.fleet }),
    ...(filter.state === null
      ? {}
      : { deliveryState: filter.state === NOT_RECORDED ? null : filter.state }),
    ...costStatusWhere(filter.costStatus),
    ...(filter.sellerId === null ? {} : { sellerId: filter.sellerId }),
    AND: and,
  };
}

/** `paid_day` leads the payment order, so that the `(market_id, paid_day)` index serves it. */
const byPayment = (direction: DeliverySort['direction']) => [
  { paidDay: direction },
  { paidAt: direction },
  { sellerOrderId: direction },
];

function orderBy({ key, direction }: DeliverySort) {
  const tie = { sellerOrderId: direction };
  // A row without the figure is neither the highest nor the lowest: it comes last.
  const figure = { sort: direction, nulls: 'last' as const };
  switch (key) {
    case 'result':
      return [{ resultAmount: figure }, tie];
    case 'courier-cost':
      return [{ costAmount: figure }, tie];
    case 'fleet-price':
      return [{ quoteAmount: figure }, tie];
    case 'margin':
      return [{ marginAmount: figure }, tie];
    case 'buyer-paid':
      return [{ buyerPaidAmount: direction }, tie];
    default:
      return byPayment(direction);
  }
}

/** {@link DeliveryListReader} on `reporting.delivery_costs`, `market_id` in every statement. */
export class PrismaDeliveryListReader implements DeliveryListReader {
  constructor(private readonly prisma: PrismaService) {}

  page(
    market: MarketContext,
    scope: DeliveryListScope,
    sort: DeliverySort,
    window: { readonly offset: number; readonly limit: number },
  ): Promise<readonly DeliveryRecord[]> {
    return this.read(market, whereOf(market, scope), orderBy(sort), window);
  }

  newest(
    market: MarketContext,
    scope: DeliveryListScope,
    after: DeliveryCursor | null,
    limit: number,
  ): Promise<readonly DeliveryRecord[]> {
    const base = whereOf(market, scope);
    if (after === null) return this.read(market, base, byPayment('desc'), { offset: 0, limit });
    const paidAt = toDate(after.paidAt);
    const where = {
      ...base,
      AND: [
        ...base.AND,
        { paidDay: { lte: dayToDate(after.paidDay) } },
        {
          OR: [{ paidAt: { lt: paidAt } }, { paidAt, sellerOrderId: { lt: after.sellerOrderId } }],
        },
      ],
    };
    return this.read(market, where, byPayment('desc'), { offset: 0, limit });
  }

  count(market: MarketContext, scope: DeliveryListScope): Promise<number> {
    return this.costs(market).count({ where: whereOf(market, scope) });
  }

  async tabCounts(
    market: MarketContext,
    currency: string,
    overCap: readonly Id<'SellerOrder'>[] | null,
  ) {
    const where = marketWhere(market, currency);
    const [stages, loss, costOverCap] = await Promise.all([
      this.costs(market).groupBy({ by: ['stage'], where, _count: { _all: true } }),
      this.costs(market).count({ where: { ...where, ...tabWhere('loss') } }),
      overCap === null
        ? null
        : overCap.length === 0
          ? 0
          : this.costs(market).count({
              where: { ...where, sellerOrderId: { in: [...overCap] } },
            }),
    ]);
    const of = (names: readonly string[] | null) =>
      stages
        .filter(({ stage }) => names?.includes(stage) ?? true)
        .reduce((sum, { _count }) => sum + _count._all, 0);
    return {
      all: of(null),
      loss,
      costOverCap,
      inProgress: of(TAB_STAGES['in-progress']),
      delivered: of(TAB_STAGES.delivered),
      cancelled: of(TAB_STAGES.cancelled),
    };
  }

  private async read(
    market: MarketContext,
    where: ReturnType<typeof whereOf>,
    order: ReturnType<typeof orderBy>,
    window: { readonly offset: number; readonly limit: number },
  ): Promise<readonly DeliveryRecord[]> {
    const rows = await this.costs(market).findMany({
      where,
      select: SELECT,
      orderBy: order,
      skip: window.offset,
      take: window.limit,
    });
    return rows.map((row) => ({
      sellerOrderId: row.sellerOrderId as Id<'SellerOrder'>,
      orderId: row.orderId as Id<'Order'>,
      sellerId: row.sellerId as Id<'Seller'>,
      currency: row.currency,
      paidAt: Temporal.Instant.fromEpochMilliseconds(row.paidAt.getTime()),
      paidDay: dateToDay(row.paidDay),
      deliveryMethod: row.deliveryMethod,
      state: row.deliveryState,
      // The CHECKs hold the stage and the reason to their closed lists.
      stage: row.stage as DeliveryStage,
      quotedFleet: row.quotedFleet,
      bookedFleet: row.bookedFleet,
      price: row.priceAmount,
      discount: row.discountAmount,
      freeDeliveryReason: row.freeDeliveryReason as FreeDeliveryReason | null,
      refunded: row.refundedAmount,
      buyerPaid: row.buyerPaidAmount,
      quote: row.quoteAmount,
      margin: row.marginAmount,
      bookedPrice: row.bookedPriceAmount,
      fees: row.feesAmount,
      creditedByMistake: row.creditedByMistakeAmount,
      costStatus: costStatusOf(row.costStatus),
      courierPrice: row.courierPriceAmount,
      // The CHECK holds it to its closed list.
      priceSource: row.priceSource as CourierPriceSource | null,
      invoiceOther: row.invoiceOtherAmount,
      cost: row.costAmount,
      result: row.resultAmount,
    }));
  }

  private costs(market: MarketContext) {
    return this.prisma.tx(market).reportingDeliveryCost;
  }
}
