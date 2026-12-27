import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import { ReportingFactConflict } from '../application/ports/fact-store';
import type {
  FeeChargeFact,
  OrderNetRevenueStore,
  OrderReads,
  PaidOrder,
  PlatformCreditStore,
  ReadOf,
  StoredOrder,
  UnsettledOrder,
} from '../application/ports/order-net-revenue-store';
import type { DeliveryCostStatus } from '../domain/delivery-cost';
import type { MarketDay } from '../domain/facts';
import type {
  OrderDelivery,
  OrderGoods,
  OrderNetRevenue,
  Part,
  PartState,
  PlatformCredit,
} from '../domain/order-net-revenue';
import { dateToDay, dayToDate } from './prisma-fact-store';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());

const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const SELECT = {
  orderId: true,
  currency: true,
  paidAt: true,
  paidDay: true,
  status: true,
  netAmount: true,
  gmvAmount: true,
  sellerOrderIds: true,
  courierSellerOrders: true,
  ledgerCommissionAmount: true,
  platformDiscountAmount: true,
  platformRefundAmount: true,
  goodsState: true,
  goodsReadAt: true,
  cashbackAmount: true,
  cashbackState: true,
  cashbackReadAt: true,
  feeAmount: true,
  feeState: true,
  feeReadAt: true,
  feesComplete: true,
  lostDisputeAmount: true,
  disputeState: true,
  disputeReadAt: true,
} as const;

/** A stored part; null while its owner was never read. The CHECKs hold the states to their list. */
const partOf = (state: string, amount: bigint | null, readAt: Date | null): ReadOf<Part> | null =>
  readAt === null ? null : { value: { state, amount } as Part, readAt: toInstant(readAt) };

const feesPartOf = (row: {
  readonly feeState: string;
  readonly feeAmount: bigint | null;
  readonly feeReadAt: Date | null;
  readonly feesComplete: boolean | null;
}): OrderReads['fees'] => {
  const part = partOf(row.feeState, row.feeAmount, row.feeReadAt);
  return part && { ...part, value: { ...part.value, complete: row.feesComplete } };
};

/**
 * {@link OrderNetRevenueStore} on `reporting.order_net_revenue`, through `PrismaService.tx(market)`
 * with `marketId` in every `where`. An order's id, currency and payment are insert-only (no UPDATE
 * grant). The row lock is the named statement `reporting.lock-order-net-revenue`.
 */
export class PrismaOrderNetRevenueStore implements OrderNetRevenueStore {
  constructor(
    private readonly prisma: PrismaService,
    private readonly now: () => Temporal.Instant,
  ) {}

  async putFeeCharges(market: MarketContext, fees: readonly FeeChargeFact[]): Promise<void> {
    if (fees.length === 0) return;
    const client = this.prisma.tx(market);
    const recordedAt = toDate(this.now());
    // Id order, so two units insert in one order.
    const sorted = [...fees].sort((a, b) => byText(a.feeChargeId, b.feeChargeId));
    const rows = sorted.map((fee) => ({
      feeChargeId: fee.feeChargeId,
      orderId: fee.orderId,
      kind: fee.kind,
      currency: fee.currency,
      amount: fee.amount,
      taxAmount: fee.tax,
      chargedAt: toDate(fee.chargedAt),
      chargedDay: dayToDate(fee.chargedDay),
    }));
    await client.reportingFeeCharge.createMany({
      data: rows.map((row) => ({
        marketId: market.marketId,
        tenantId: market.tenantId,
        ...row,
        recordedAt,
      })),
      skipDuplicates: true,
    });
    const stored = await client.reportingFeeCharge.findMany({
      where: {
        marketId: market.marketId,
        feeChargeId: { in: rows.map((row) => row.feeChargeId) },
      },
      select: {
        feeChargeId: true,
        orderId: true,
        kind: true,
        currency: true,
        amount: true,
        taxAmount: true,
        chargedAt: true,
      },
    });
    const byId = new Map(stored.map((row) => [row.feeChargeId, row]));
    for (const fee of rows) {
      const row = byId.get(fee.feeChargeId);
      if (
        row === undefined ||
        row.orderId !== fee.orderId ||
        row.kind !== fee.kind ||
        row.currency !== fee.currency ||
        row.amount !== fee.amount ||
        row.taxAmount !== fee.taxAmount ||
        row.chargedAt.getTime() !== fee.chargedAt.getTime()
      ) {
        throw new ReportingFactConflict('fee-charge', fee.feeChargeId);
      }
    }
  }

  async lock(market: MarketContext, orders: readonly PaidOrder[]): Promise<readonly StoredOrder[]> {
    const wanted = new Map(orders.map((order) => [order.orderId as string, order]));
    if (wanted.size === 0) return [];
    const client = this.prisma.tx(market);
    const ids = [...wanted.keys()].sort(byText);
    const where = { marketId: market.marketId, orderId: { in: ids } };
    const there = new Set(
      (await client.reportingOrderNetRevenue.findMany({ where, select: { orderId: true } })).map(
        (row) => row.orderId,
      ),
    );
    const missing = ids.flatMap((id) => (there.has(id) ? [] : (wanted.get(id) ?? [])));
    if (missing.length > 0) {
      const recordedAt = toDate(this.now());
      // An insert waits for another unit that inserts the same order, so after it every row is there.
      await client.reportingOrderNetRevenue.createMany({
        data: missing.map((order) => ({
          marketId: market.marketId,
          tenantId: market.tenantId,
          orderId: order.orderId,
          currency: order.currency,
          paidAt: toDate(order.paidAt),
          paidDay: dayToDate(order.paidDay),
          recordedAt,
          updatedAt: recordedAt,
        })),
        skipDuplicates: true,
      });
    }
    await this.prisma.namedQuery(market, 'reporting.lock-order-net-revenue', { orderIds: ids });
    const rows = await client.reportingOrderNetRevenue.findMany({
      where,
      select: SELECT,
      orderBy: { orderId: 'asc' },
    });
    return rows.map((row): StoredOrder => {
      const order = wanted.get(row.orderId);
      if (
        order === undefined ||
        row.currency !== order.currency ||
        row.paidAt.getTime() !== order.paidAt.epochMilliseconds
      ) {
        throw new ReportingFactConflict('order-net-revenue', row.orderId);
      }
      return {
        // The stored day stays, also when the Market's zone is configured differently later.
        order: { ...order, paidDay: dateToDay(row.paidDay) },
        figure: { status: row.status as OrderNetRevenue['status'], net: row.netAmount },
        reads: {
          goods:
            row.goodsReadAt === null ||
            row.gmvAmount === null ||
            row.courierSellerOrders === null ||
            row.ledgerCommissionAmount === null
              ? null
              : {
                  value: {
                    state: row.goodsState as OrderGoods['state'],
                    gmv: row.gmvAmount,
                    sellerOrderIds: row.sellerOrderIds as Id<'SellerOrder'>[],
                    courierSellerOrders: row.courierSellerOrders,
                    ledgerCommission: row.ledgerCommissionAmount,
                    platformDiscounts: row.platformDiscountAmount,
                    platformRefunds: row.platformRefundAmount,
                  },
                  readAt: toInstant(row.goodsReadAt),
                },
          cashback: partOf(row.cashbackState, row.cashbackAmount, row.cashbackReadAt),
          fees: feesPartOf(row),
          lostDisputes: partOf(row.disputeState, row.lostDisputeAmount, row.disputeReadAt),
        },
      };
    });
  }

  async deliveries(
    market: MarketContext,
    orderIds: readonly string[],
  ): Promise<ReadonlyMap<string, readonly OrderDelivery[]>> {
    const rows = await this.prisma.tx(market).reportingDeliveryCost.findMany({
      where: { marketId: market.marketId, orderId: { in: [...orderIds] } },
      select: {
        orderId: true,
        costStatus: true,
        buyerPaidAmount: true,
        feesAmount: true,
        creditedByMistakeAmount: true,
        resultAmount: true,
      },
    });
    const byOrder = new Map<string, OrderDelivery[]>();
    for (const row of rows) {
      const deliveries = byOrder.get(row.orderId) ?? [];
      byOrder.set(row.orderId, deliveries);
      deliveries.push({
        status: row.costStatus as DeliveryCostStatus,
        buyerPaid: row.buyerPaidAmount,
        fees: row.feesAmount,
        creditedByMistake: row.creditedByMistakeAmount,
        result: row.resultAmount,
      });
    }
    return byOrder;
  }

  async commissions(
    market: MarketContext,
    sellerOrderIds: readonly string[],
  ): Promise<ReadonlyMap<string, bigint>> {
    const totals = new Map<string, bigint>();
    if (sellerOrderIds.length === 0) return totals;
    const rows = await this.prisma.tx(market).reportingLedgerEntry.findMany({
      where: {
        marketId: market.marketId,
        sellerOrderId: { in: [...sellerOrderIds] },
        kind: { in: ['commission', 'refund-commission'] },
      },
      select: { sellerOrderId: true, kind: true, amount: true },
    });
    for (const row of rows) {
      const signed = row.kind === 'commission' ? row.amount : -row.amount;
      totals.set(row.sellerOrderId, (totals.get(row.sellerOrderId) ?? 0n) + signed);
    }
    return totals;
  }

  async ordersOf(
    market: MarketContext,
    sellerOrderIds: readonly string[],
  ): Promise<readonly PaidOrder[]> {
    const rows = await this.prisma.tx(market).reportingSellerOrder.findMany({
      where: { marketId: market.marketId, sellerOrderId: { in: [...new Set(sellerOrderIds)] } },
      select: { orderId: true, currency: true, paidAt: true, paidDay: true },
    });
    const orders = new Map<string, PaidOrder>();
    for (const { orderId, currency, paidAt, paidDay } of rows) {
      if (paidAt === null || paidDay === null) continue;
      orders.set(orderId, {
        orderId: orderId as Id<'Order'>,
        currency,
        paidAt: toInstant(paidAt),
        paidDay: dateToDay(paidDay),
      });
    }
    return [...orders.values()];
  }

  async unsettled(
    market: MarketContext,
    after: string | null,
    limit: number,
  ): Promise<readonly UnsettledOrder[]> {
    const rows = await this.prisma.tx(market).reportingOrderNetRevenue.findMany({
      where: {
        marketId: market.marketId,
        // The partial index `order_net_revenue_market_id_order_id_unsettled_idx`.
        status: { in: ['waiting', 'disputed', 'unknown'] },
        ...(after === null ? {} : { orderId: { gt: after } }),
      },
      select: { orderId: true, sellerOrderIds: true, goodsState: true, commissionState: true },
      orderBy: { orderId: 'asc' },
      take: limit,
    });
    return rows.map((row) => ({
      orderId: row.orderId as Id<'Order'>,
      ledgerBehind:
        row.goodsState === 'known' && row.commissionState === 'waiting'
          ? (row.sellerOrderIds as Id<'SellerOrder'>[])
          : [],
    }));
  }

  async paidOn(
    market: MarketContext,
    day: MarketDay,
    after: string | null,
    limit: number,
  ): Promise<readonly Id<'Order'>[]> {
    const rows = await this.prisma.tx(market).reportingOrderNetRevenue.findMany({
      where: {
        marketId: market.marketId,
        paidDay: dayToDate(day),
        ...(after === null ? {} : { orderId: { gt: after } }),
      },
      select: { orderId: true },
      orderBy: { orderId: 'asc' },
      take: limit,
    });
    return rows.map((row) => row.orderId as Id<'Order'>);
  }

  async save(
    market: MarketContext,
    orderId: Id<'Order'>,
    reads: OrderReads,
    figure: OrderNetRevenue,
  ): Promise<void> {
    const readAt = (read: ReadOf<unknown> | null) => (read === null ? null : toDate(read.readAt));
    const goods = reads.goods?.value ?? null;
    const waiting: PartState = 'waiting';
    await this.prisma.tx(market).reportingOrderNetRevenue.updateMany({
      where: { marketId: market.marketId, orderId },
      data: {
        status: figure.status,
        netAmount: figure.net,
        gmvAmount: goods?.gmv ?? null,
        sellerOrderIds: [...(goods?.sellerOrderIds ?? [])],
        courierSellerOrders: goods?.courierSellerOrders ?? null,
        ledgerCommissionAmount: goods?.ledgerCommission ?? null,
        goodsState: goods?.state ?? waiting,
        goodsReadAt: readAt(reads.goods),
        platformDiscountAmount: figure.platformDiscounts.amount,
        platformRefundAmount: figure.platformRefunds.amount,
        commissionState: figure.commission.state,
        commissionAmount: figure.commission.amount,
        deliveryState: figure.deliveryResult.state,
        deliveryResultAmount: figure.deliveryResult.amount,
        cashbackState: figure.cashback.state,
        cashbackAmount: figure.cashback.amount,
        cashbackReadAt: readAt(reads.cashback),
        feeState: figure.fees.state,
        feeAmount: figure.fees.amount,
        feeReadAt: readAt(reads.fees),
        feesComplete: reads.fees?.value.complete ?? null,
        disputeState: figure.lostDisputes.state,
        lostDisputeAmount: figure.lostDisputes.amount,
        disputeReadAt: readAt(reads.lostDisputes),
        updatedAt: toDate(this.now()),
      },
    });
  }
}

/**
 * {@link PlatformCreditStore} on `reporting.platform_credits`. A credit's key, kind, currency and
 * day are insert-only (no UPDATE grant).
 */
export class PrismaPlatformCreditStore implements PlatformCreditStore {
  constructor(
    private readonly prisma: PrismaService,
    private readonly now: () => Temporal.Instant,
  ) {}

  async put(
    market: MarketContext,
    credits: readonly (ReadOf<PlatformCredit> & { readonly givenDay: MarketDay })[],
  ): Promise<void> {
    if (credits.length === 0) return;
    const client = this.prisma.tx(market);
    const recordedAt = toDate(this.now());
    // Key order, so two units write in one order.
    const sorted = [...credits].sort(
      (a, b) =>
        byText(a.value.source, b.value.source) || byText(a.value.creditId, b.value.creditId),
    );
    await client.reportingPlatformCredit.createMany({
      data: sorted.map(({ value, givenDay, readAt }) => ({
        marketId: market.marketId,
        tenantId: market.tenantId,
        source: value.source,
        creditId: value.creditId,
        kind: value.kind,
        currency: value.currency,
        givenAt: toDate(value.givenAt),
        givenDay: dayToDate(givenDay),
        amount: value.amount,
        takenBackAmount: value.takenBack,
        readAt: toDate(readAt),
        recordedAt,
      })),
      skipDuplicates: true,
    });
    const stored = await client.reportingPlatformCredit.findMany({
      where: {
        marketId: market.marketId,
        creditId: { in: sorted.map((credit) => credit.value.creditId) },
      },
      select: { source: true, creditId: true, kind: true, currency: true, givenAt: true },
    });
    const byKey = new Map(stored.map((row) => [`${row.source} ${row.creditId}`, row]));
    for (const { value, readAt } of sorted) {
      const row = byKey.get(`${value.source} ${value.creditId}`);
      if (
        row === undefined ||
        row.kind !== value.kind ||
        row.currency !== value.currency ||
        row.givenAt.getTime() !== value.givenAt.epochMilliseconds
      ) {
        throw new ReportingFactConflict('platform-credit', value.creditId);
      }
      // Nothing to do when a later read is stored: count 0 is not an error.
      await client.reportingPlatformCredit.updateMany({
        where: {
          marketId: market.marketId,
          source: value.source,
          creditId: value.creditId,
          readAt: { lte: toDate(readAt) },
        },
        data: {
          amount: value.amount,
          takenBackAmount: value.takenBack,
          readAt: toDate(readAt),
        },
      });
    }
  }
}
