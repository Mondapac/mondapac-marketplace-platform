import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../../platform/persistence/prisma.service';
import type {
  CountedOrdersRepository,
  CountingSweep,
} from '../../application/ports/counted-orders.repository';
import type { CountedOrder } from '../../domain/counting/counted-order';
import type { CountingWindow } from '../../domain/counting/purchase-totals';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());

interface CountedRow {
  readonly sellerOrderId: string;
  readonly orderId: string;
  readonly accountId: string;
  readonly deliveredAt: Date;
  readonly currency: string;
  readonly paidGoodsMinor: bigint;
  readonly refundedGoodsMinor: bigint;
  readonly refundKeptMinor: bigint;
}

const countedOf = (row: CountedRow): CountedOrder => ({
  orderId: row.orderId as Id<'Order'>,
  sellerOrderId: row.sellerOrderId as Id<'SellerOrder'>,
  accountId: row.accountId as Id<'Account'>,
  deliveredAt: toInstant(row.deliveredAt),
  currency: row.currency,
  paidGoods: row.paidGoodsMinor,
  refundedGoods: row.refundedGoodsMinor,
  refundKeptForLevel: row.refundKeptMinor,
});

/** {@link CountedOrdersRepository}, scoped by `marketId` in every `where`. */
export class PrismaCountedOrdersRepository implements CountedOrdersRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findMany(market: MarketContext, sellerOrderIds: readonly Id<'SellerOrder'>[]) {
    const rows = await this.prisma.tx(market).membershipsClubCountedOrder.findMany({
      where: { marketId: market.marketId, sellerOrderId: { in: [...sellerOrderIds] } },
    });
    return rows.map(countedOf);
  }

  async addMissing(market: MarketContext, rows: readonly CountedOrder[], now: Temporal.Instant) {
    // In id order, so that two writers of the same rows never wait for each other in a circle.
    const sorted = [...rows].sort((a, b) => a.sellerOrderId.localeCompare(b.sellerOrderId));
    const inserted = await this.prisma.tx(market).membershipsClubCountedOrder.createMany({
      data: sorted.map((row) => ({
        marketId: market.marketId,
        tenantId: market.tenantId,
        sellerOrderId: row.sellerOrderId,
        orderId: row.orderId,
        accountId: row.accountId,
        deliveredAt: toDate(row.deliveredAt),
        currency: row.currency,
        paidGoodsMinor: row.paidGoods,
        refundedGoodsMinor: row.refundedGoods,
        refundKeptMinor: row.refundKeptForLevel,
        countedAt: toDate(now),
        updatedAt: toDate(now),
      })),
      skipDuplicates: true,
    });
    return inserted.count;
  }

  async raiseRefunds(market: MarketContext, row: CountedOrder, now: Temporal.Instant) {
    const updated = await this.prisma.tx(market).membershipsClubCountedOrder.updateMany({
      where: {
        marketId: market.marketId,
        sellerOrderId: row.sellerOrderId,
        refundedGoodsMinor: { lte: row.refundedGoods },
        refundKeptMinor: { lte: row.refundKeptForLevel },
        OR: [
          { refundedGoodsMinor: { lt: row.refundedGoods } },
          { refundKeptMinor: { lt: row.refundKeptForLevel } },
        ],
      },
      data: {
        refundedGoodsMinor: row.refundedGoods,
        refundKeptMinor: row.refundKeptForLevel,
        updatedAt: toDate(now),
      },
    });
    return updated.count === 1;
  }

  async removeAllOf(market: MarketContext, accountIds: readonly Id<'Account'>[]) {
    const removed = await this.prisma.tx(market).membershipsClubCountedOrder.deleteMany({
      where: { marketId: market.marketId, accountId: { in: [...accountIds] } },
    });
    return removed.count;
  }

  async ofOrdersInWindow(market: MarketContext, accountId: Id<'Account'>, window: CountingWindow) {
    const tx = this.prisma.tx(market);
    const inside = await tx.membershipsClubCountedOrder.findMany({
      where: {
        marketId: market.marketId,
        accountId,
        deliveredAt: { gte: toDate(window.since), lt: toDate(window.until) },
      },
      select: { orderId: true },
      distinct: ['orderId'],
    });
    if (inside.length === 0) return [];
    const rows = await tx.membershipsClubCountedOrder.findMany({
      where: {
        marketId: market.marketId,
        accountId,
        orderId: { in: inside.map((row) => row.orderId) },
      },
      orderBy: [{ deliveredAt: 'asc' }, { sellerOrderId: 'asc' }],
    });
    return rows.map(countedOf);
  }

  async sweep(market: MarketContext): Promise<CountingSweep | null> {
    const row = await this.prisma.tx(market).membershipsClubCountingSweep.findFirst({
      where: { marketId: market.marketId },
    });
    return row === null
      ? null
      : {
          startedAt: toInstant(row.startedAt),
          from: toInstant(row.windowFrom),
          to: toInstant(row.windowTo),
          after:
            row.afterDeliveredAt === null || row.afterSellerOrderId === null
              ? null
              : {
                  deliveredAt: toInstant(row.afterDeliveredAt),
                  sellerOrderId: row.afterSellerOrderId as Id<'SellerOrder'>,
                },
          finishedAt: row.finishedAt === null ? null : toInstant(row.finishedAt),
        };
  }

  async startSweep(market: MarketContext, sweep: CountingSweep, previous: CountingSweep | null) {
    const tx = this.prisma.tx(market);
    const data = {
      startedAt: toDate(sweep.startedAt),
      windowFrom: toDate(sweep.from),
      windowTo: toDate(sweep.to),
      ...placeOf(sweep),
    };
    if (previous === null) {
      const inserted = await tx.membershipsClubCountingSweep.createMany({
        data: [{ marketId: market.marketId, tenantId: market.tenantId, ...data }],
        skipDuplicates: true,
      });
      return inserted.count === 1;
    }
    const replaced = await tx.membershipsClubCountingSweep.updateMany({
      where: { marketId: market.marketId, startedAt: toDate(previous.startedAt) },
      data,
    });
    return replaced.count === 1;
  }

  async advanceSweep(market: MarketContext, sweep: CountingSweep) {
    const moved = await this.prisma.tx(market).membershipsClubCountingSweep.updateMany({
      where: {
        marketId: market.marketId,
        startedAt: toDate(sweep.startedAt),
        finishedAt: null,
      },
      data: placeOf(sweep),
    });
    return moved.count === 1;
  }
}

const placeOf = (sweep: CountingSweep) => ({
  afterDeliveredAt: sweep.after === null ? null : toDate(sweep.after.deliveredAt),
  afterSellerOrderId: sweep.after?.sellerOrderId ?? null,
  finishedAt: sweep.finishedAt === null ? null : toDate(sweep.finishedAt),
});
