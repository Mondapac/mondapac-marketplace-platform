import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import { DELIVERY_COSTS_BACKFILL_KIND } from '../application/ports/backfill-progress-store';
import type {
  DeliveryReportReader,
  DeliveryScope,
  FreeDeliveryGroup,
} from '../application/ports/delivery-report-reader';
import {
  TOLD_COST_STATUSES,
  type DeliveryCostStatus,
  type FreeDeliveryReason,
} from '../domain/delivery-cost';
import {
  isDeliveryCostStatus,
  type DeliveryFigures,
  type DeliveryGroup,
  type DeliveryLoss,
  type DeliveryRoute,
  type UnplacedCharges,
} from '../domain/delivery-report';
import type { MarketDay } from '../domain/facts';
import { dateToDay, dayToDate } from './prisma-fact-store';

const SUMS = {
  _count: { _all: true },
  _sum: {
    priceAmount: true,
    discountAmount: true,
    refundedAmount: true,
    buyerPaidAmount: true,
    quoteAmount: true,
    courierEstimateAmount: true,
    courierPriceAmount: true,
    feesAmount: true,
    invoiceOtherAmount: true,
    disputedCharges: true,
    disputedAmount: true,
    costAmount: true,
    creditedByMistakeAmount: true,
    resultAmount: true,
  },
} as const;

interface SummedRow {
  readonly costStatus: string;
  readonly _count: { readonly _all: number };
  readonly _sum: Readonly<
    Record<Exclude<keyof (typeof SUMS)['_sum'], 'disputedCharges'>, bigint | null>
  > & { readonly disputedCharges: number | null };
}

const figuresOf = ({ _count, _sum }: SummedRow): DeliveryFigures => ({
  deliveries: _count._all,
  price: _sum.priceAmount ?? 0n,
  freeDelivery: _sum.discountAmount ?? 0n,
  refunded: _sum.refundedAmount ?? 0n,
  buyersPaid: _sum.buyerPaidAmount ?? 0n,
  quoted: _sum.quoteAmount ?? 0n,
  courierEstimate: _sum.courierEstimateAmount ?? 0n,
  courierPrice: _sum.courierPriceAmount ?? 0n,
  fees: _sum.feesAmount ?? 0n,
  invoiceOther: _sum.invoiceOtherAmount ?? 0n,
  courierCost: _sum.costAmount ?? 0n,
  creditedByMistake: _sum.creditedByMistakeAmount ?? 0n,
  result: _sum.resultAmount ?? 0n,
});

export function costStatusOf(value: string): DeliveryCostStatus {
  // The CHECK holds the column to the closed list.
  if (!isDeliveryCostStatus(value)) throw new Error('reporting.delivery_costs: unknown status');
  return value;
}

const groupOf = <K>(row: SummedRow, key: K): DeliveryGroup<K> => ({
  key,
  status: costStatusOf(row.costStatus),
  figures: figuresOf(row),
  disputed: { charges: row._sum.disputedCharges ?? 0, amount: row._sum.disputedAmount ?? 0n },
});

/** An amount every row with a told cost has (CHECK). */
function known(amount: bigint | null): bigint {
  if (amount === null) throw new Error('reporting.delivery_costs: a told cost without its amounts');
  return amount;
}

/**
 * {@link DeliveryReportReader} on `reporting.delivery_costs`: grouped reads of one Market's range by
 * `(market_id, paid_day)`, and the losses by the partial index on `(market_id, result)`.
 * The charges no delivery carries come from `reporting.courier_invoices`.
 */
export class PrismaDeliveryReportReader implements DeliveryReportReader {
  constructor(private readonly prisma: PrismaService) {}

  async totals(
    market: MarketContext,
    scope: DeliveryScope,
  ): Promise<readonly DeliveryGroup<null>[]> {
    const rows = await this.costs(market).groupBy({
      by: ['costStatus'],
      where: whereOf(market, scope),
      ...SUMS,
    });
    return rows.map((row) => groupOf(row, null));
  }

  async byDay(
    market: MarketContext,
    scope: DeliveryScope,
  ): Promise<readonly DeliveryGroup<MarketDay>[]> {
    const rows = await this.costs(market).groupBy({
      by: ['paidDay', 'costStatus'],
      where: whereOf(market, scope),
      ...SUMS,
    });
    return rows.map((row) => groupOf(row, dateToDay(row.paidDay)));
  }

  async byRoute(
    market: MarketContext,
    scope: DeliveryScope,
  ): Promise<readonly DeliveryGroup<DeliveryRoute>[]> {
    const rows = await this.costs(market).groupBy({
      by: ['bookedFleet', 'quotedFleet', 'deliveryState', 'deliveryMethod', 'costStatus'],
      where: whereOf(market, scope),
      ...SUMS,
    });
    return rows.map((row) => {
      const { bookedFleet, quotedFleet, deliveryState, deliveryMethod } = row;
      return groupOf(row, { bookedFleet, quotedFleet, deliveryState, deliveryMethod });
    });
  }

  async byStore(
    market: MarketContext,
    scope: DeliveryScope,
  ): Promise<readonly DeliveryGroup<Id<'Seller'>>[]> {
    const rows = await this.costs(market).groupBy({
      by: ['sellerId', 'costStatus'],
      where: whereOf(market, scope),
      ...SUMS,
    });
    return rows.map((row) => groupOf(row, row.sellerId as Id<'Seller'>));
  }

  async freeDelivery(
    market: MarketContext,
    scope: DeliveryScope,
  ): Promise<readonly FreeDeliveryGroup[]> {
    const rows = await this.costs(market).groupBy({
      by: ['freeDeliveryReason'],
      where: {
        ...whereOf(market, scope),
        costStatus: { in: [...TOLD_COST_STATUSES] },
        discountAmount: { gt: 0n },
      },
      _count: { _all: true },
      _sum: { discountAmount: true },
    });
    return rows.map((row) => ({
      // The CHECK holds the column to the closed list.
      reason: row.freeDeliveryReason as FreeDeliveryReason | null,
      deliveries: row._count._all,
      amount: row._sum.discountAmount ?? 0n,
    }));
  }

  async cancelledQuotes(market: MarketContext, scope: DeliveryScope): Promise<bigint> {
    const sum = await this.costs(market).aggregate({
      where: {
        ...whereOf(market, scope),
        costStatus: { in: [...TOLD_COST_STATUSES] },
        courierEstimateAmount: 0n,
        // A replacement courier booked for nothing was kept, not cancelled.
        OR: [{ bookedPriceAmount: null }, { bookedPriceAmount: { gt: 0n } }],
      },
      _sum: { quoteAmount: true },
    });
    return sum._sum.quoteAmount ?? 0n;
  }

  async unplacedCharges(
    market: MarketContext,
    { currency, range }: DeliveryScope,
  ): Promise<readonly UnplacedCharges[]> {
    const rows = await this.prisma.tx(market).reportingCourierInvoice.groupBy({
      by: ['issuedOn', 'fleet'],
      where: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        currency,
        issuedOn: { gte: dayToDate(range.from), lte: dayToDate(range.to) },
        unplacedCharges: { gt: 0 },
      },
      _sum: { unplacedCharges: true, unplacedAmount: true },
    });
    return rows.map((row) => ({
      issuedOn: dateToDay(row.issuedOn),
      fleet: row.fleet,
      billed: { charges: row._sum.unplacedCharges ?? 0, amount: row._sum.unplacedAmount ?? 0n },
    }));
  }

  async biggestLosses(
    market: MarketContext,
    scope: DeliveryScope,
    limit: number,
  ): Promise<readonly DeliveryLoss[]> {
    const rows = await this.costs(market).findMany({
      where: { ...whereOf(market, scope), resultAmount: { lt: 0n } },
      orderBy: [{ resultAmount: 'asc' }, { sellerOrderId: 'asc' }],
      take: limit,
      select: {
        sellerOrderId: true,
        orderId: true,
        sellerId: true,
        paidDay: true,
        priceAmount: true,
        discountAmount: true,
        refundedAmount: true,
        buyerPaidAmount: true,
        quoteAmount: true,
        courierEstimateAmount: true,
        courierPriceAmount: true,
        feesAmount: true,
        invoiceOtherAmount: true,
        costAmount: true,
        creditedByMistakeAmount: true,
        resultAmount: true,
      },
    });
    return rows.map((row) => ({
      sellerOrderId: row.sellerOrderId as Id<'SellerOrder'>,
      orderId: row.orderId as Id<'Order'>,
      sellerId: row.sellerId as Id<'Seller'>,
      paidDay: dateToDay(row.paidDay),
      price: row.priceAmount,
      freeDelivery: row.discountAmount,
      refunded: row.refundedAmount,
      buyerPaid: row.buyerPaidAmount,
      quoted: known(row.quoteAmount),
      courierEstimate: known(row.courierEstimateAmount),
      courierPrice: known(row.courierPriceAmount),
      fees: row.feesAmount,
      invoiceOther: row.invoiceOtherAmount,
      courierCost: known(row.costAmount),
      creditedByMistake: row.creditedByMistakeAmount,
      result: known(row.resultAmount),
    }));
  }

  async backfill(
    market: MarketContext,
  ): Promise<{ readonly until: Temporal.Instant; readonly finished: boolean } | null> {
    const row = await this.prisma.tx(market).reportingBackfillProgress.findFirst({
      where: { marketId: market.marketId, kind: DELIVERY_COSTS_BACKFILL_KIND },
      select: { until: true, finishedAt: true },
    });
    if (row === null) return null;
    return {
      until: Temporal.Instant.fromEpochMilliseconds(row.until.getTime()),
      finished: row.finishedAt !== null,
    };
  }

  private costs(market: MarketContext) {
    return this.prisma.tx(market).reportingDeliveryCost;
  }
}

const whereOf = (market: MarketContext, { currency, range }: DeliveryScope) => ({
  marketId: market.marketId,
  tenantId: market.tenantId,
  currency,
  paidDay: { gte: dayToDate(range.from), lte: dayToDate(range.to) },
});
