import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  CommissionRewardRepository,
  RewardHold,
  RewardSource,
} from '../application/ports/commission-reward.repository';
import type {
  CommissionReward,
  RewardCloseReason,
  RewardEntry,
  RewardEntryKind,
  RewardHoldStatus,
  RewardKind,
  RewardSourceKind,
  RewardSourcePart,
} from '../domain/commission-reward';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());

interface RewardRow {
  readonly id: string;
  readonly sellerId: string;
  readonly sourceKind: string;
  readonly sourceId: string;
  readonly sourcePart: string;
  readonly kind: string;
  readonly rateBps: number | null;
  readonly capMinor: bigint | null;
  readonly currency: string;
  readonly startsAt: Date;
  readonly endsAt: Date;
  readonly takenMinor: bigint;
  readonly grantedAt: Date;
  readonly cancelledAt: Date | null;
}

const toReward = (row: RewardRow): CommissionReward => ({
  id: row.id as Id<'CommissionReward'>,
  sellerId: row.sellerId as Id<'Seller'>,
  sourceKind: row.sourceKind as RewardSourceKind,
  sourceId: row.sourceId as Id,
  sourcePart: row.sourcePart as RewardSourcePart,
  kind: row.kind as RewardKind,
  rateBps: row.rateBps,
  capMinor: row.capMinor,
  currency: row.currency,
  startsAt: toInstant(row.startsAt),
  endsAt: toInstant(row.endsAt),
  takenMinor: row.takenMinor,
  grantedAt: toInstant(row.grantedAt),
  cancelledAt: row.cancelledAt === null ? null : toInstant(row.cancelledAt),
});

interface HoldRow {
  readonly sellerOrderId: string;
  readonly sellerId: string;
  readonly orderId: string;
  readonly status: string;
  readonly heldAt: Date;
}

const toHold = (row: HoldRow): RewardHold => ({
  sellerOrderId: row.sellerOrderId as Id<'SellerOrder'>,
  sellerId: row.sellerId as Id<'Seller'>,
  orderId: row.orderId as Id<'Order'>,
  status: row.status as RewardHoldStatus,
  heldAt: toInstant(row.heldAt),
});

/**
 * {@link CommissionRewardRepository} on the four `commission_payouts.commission_reward*` tables,
 * scoped by `marketId` in every `where`. A row is locked by an UPDATE that changes nothing that
 * matters (the application client sends no raw SQL), one row after the other in the order of the ids.
 * The next lower-rate period of a seller has no row yet: `lockRates` takes a named advisory lock.
 */
export class PrismaCommissionRewardRepository implements CommissionRewardRepository {
  constructor(private readonly prisma: PrismaService) {}

  async lockSource(market: MarketContext, source: RewardSource, now: Temporal.Instant) {
    const tx = this.prisma.tx(market);
    const where = { marketId: market.marketId, sourceKind: source.kind, sourceId: source.id };
    await tx.commissionPayoutsRewardSource.createMany({
      data: [{ ...where, tenantId: market.tenantId, createdAt: toDate(now), version: 1 }],
      skipDuplicates: true,
    });
    await tx.commissionPayoutsRewardSource.updateMany({
      where,
      data: { version: { increment: 1 } },
    });
    const row = await tx.commissionPayoutsRewardSource.findFirst({
      where,
      select: { closedAt: true },
    });
    if (row === null) throw new Error('commission-payouts: a reward source without its row');
    return { closed: row.closedAt !== null };
  }

  async closeSource(
    market: MarketContext,
    source: RewardSource,
    reason: RewardCloseReason,
    now: Temporal.Instant,
  ) {
    await this.prisma.tx(market).commissionPayoutsRewardSource.updateMany({
      where: {
        marketId: market.marketId,
        sourceKind: source.kind,
        sourceId: source.id,
        closedAt: null,
      },
      data: { closedAt: toDate(now), closeReason: reason },
    });
  }

  async bySource(market: MarketContext, source: RewardSource) {
    const rows = await this.prisma.tx(market).commissionPayoutsReward.findMany({
      where: { marketId: market.marketId, sourceKind: source.kind, sourceId: source.id },
      orderBy: { id: 'asc' },
    });
    return rows.map(toReward);
  }

  async ofSeller(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    kind: RewardSourceKind,
    sourceIds: readonly Id[],
  ) {
    if (sourceIds.length === 0) return [];
    const rows = await this.prisma.tx(market).commissionPayoutsReward.findMany({
      where: {
        marketId: market.marketId,
        sourceKind: kind,
        sourceId: { in: [...sourceIds] },
        sellerId,
      },
      orderBy: { id: 'asc' },
    });
    return rows.map(toReward);
  }

  async lockRates(market: MarketContext, sellerIds: readonly Id<'Seller'>[]) {
    for (const sellerId of [...new Set(sellerIds)].sort()) {
      await this.prisma.namedQuery(market, 'commission-payouts.lock-seller-rewards', { sellerId });
    }
  }

  async lastRateEnd(market: MarketContext, sellerId: Id<'Seller'>) {
    const row = await this.prisma.tx(market).commissionPayoutsReward.findFirst({
      where: { marketId: market.marketId, sellerId, kind: 'RATE', cancelledAt: null },
      orderBy: { endsAt: 'desc' },
      select: { endsAt: true },
    });
    return row === null ? null : toInstant(row.endsAt);
  }

  async insert(market: MarketContext, rewards: readonly CommissionReward[]) {
    if (rewards.length === 0) return;
    // Never `skipDuplicates`: it would also swallow a refused lower-rate period.
    await this.prisma.tx(market).commissionPayoutsReward.createMany({
      data: rewards.map((reward) => ({
        id: reward.id,
        marketId: market.marketId,
        tenantId: market.tenantId,
        sellerId: reward.sellerId,
        sourceKind: reward.sourceKind,
        sourceId: reward.sourceId,
        sourcePart: reward.sourcePart,
        kind: reward.kind,
        rateBps: reward.rateBps,
        capMinor: reward.capMinor,
        currency: reward.currency,
        startsAt: toDate(reward.startsAt),
        endsAt: toDate(reward.endsAt),
        grantedAt: toDate(reward.grantedAt),
      })),
    });
  }

  async cancel(
    market: MarketContext,
    rewardIds: readonly Id<'CommissionReward'>[],
    now: Temporal.Instant,
  ) {
    for (const id of [...rewardIds].sort()) {
      await this.prisma.tx(market).commissionPayoutsReward.updateMany({
        where: { marketId: market.marketId, id, cancelledAt: null },
        data: { cancelledAt: toDate(now) },
      });
    }
  }

  async liveOf(market: MarketContext, sellerIds: readonly Id<'Seller'>[], now: Temporal.Instant) {
    if (sellerIds.length === 0) return [];
    const rows = await this.prisma.tx(market).commissionPayoutsReward.findMany({
      where: {
        marketId: market.marketId,
        sellerId: { in: [...sellerIds] },
        cancelledAt: null,
        endsAt: { gt: toDate(now) },
        startsAt: { lte: toDate(now) },
      },
      orderBy: { id: 'asc' },
    });
    return rows.map(toReward);
  }

  async lock(market: MarketContext, rewardIds: readonly Id<'CommissionReward'>[]) {
    if (rewardIds.length === 0) return [];
    const tx = this.prisma.tx(market);
    const ids = [...new Set(rewardIds)].sort();
    for (const id of ids) {
      await tx.commissionPayoutsReward.updateMany({
        where: { marketId: market.marketId, id },
        data: { takenMinor: { increment: 0 } },
      });
    }
    const rows = await tx.commissionPayoutsReward.findMany({
      where: { marketId: market.marketId, id: { in: ids } },
      orderBy: { id: 'asc' },
    });
    return rows.map(toReward);
  }

  async openHolds(
    market: MarketContext,
    holds: readonly Pick<RewardHold, 'sellerOrderId' | 'sellerId' | 'orderId'>[],
    now: Temporal.Instant,
  ) {
    const created = await this.prisma.tx(market).commissionPayoutsRewardHold.createMany({
      data: [...holds]
        .sort((a, b) => (a.sellerOrderId < b.sellerOrderId ? -1 : 1))
        .map((hold) => ({
          marketId: market.marketId,
          tenantId: market.tenantId,
          sellerOrderId: hold.sellerOrderId,
          sellerId: hold.sellerId,
          orderId: hold.orderId,
          status: 'HELD',
          heldAt: toDate(now),
          version: 1,
        })),
      skipDuplicates: true,
    });
    return created.count === holds.length;
  }

  async lockHolds(market: MarketContext, sellerOrderIds: readonly Id<'SellerOrder'>[]) {
    const tx = this.prisma.tx(market);
    const ids = [...new Set(sellerOrderIds)].sort();
    let found = 0;
    for (const sellerOrderId of ids) {
      const locked = await tx.commissionPayoutsRewardHold.updateMany({
        where: { marketId: market.marketId, sellerOrderId },
        data: { version: { increment: 1 } },
      });
      found += locked.count;
    }
    if (found === 0) return [];
    const rows = await tx.commissionPayoutsRewardHold.findMany({
      where: { marketId: market.marketId, sellerOrderId: { in: ids } },
      orderBy: { sellerOrderId: 'asc' },
    });
    return rows.map(toHold);
  }

  async holdsOf(market: MarketContext, orderId: Id<'Order'>) {
    const rows = await this.prisma.tx(market).commissionPayoutsRewardHold.findMany({
      where: { marketId: market.marketId, orderId },
      orderBy: { sellerOrderId: 'asc' },
    });
    return rows.map(toHold);
  }

  async settleHold(
    market: MarketContext,
    sellerOrderId: Id<'SellerOrder'>,
    status: Exclude<RewardHoldStatus, 'HELD'>,
    now: Temporal.Instant,
  ) {
    await this.prisma.tx(market).commissionPayoutsRewardHold.updateMany({
      where: { marketId: market.marketId, sellerOrderId, status: 'HELD' },
      data: { status, settledAt: toDate(now) },
    });
  }

  async ordersStillHeld(
    market: MarketContext,
    query: {
      readonly before: Temporal.Instant;
      readonly after: Id<'Order'> | null;
      readonly limit: number;
    },
  ) {
    const rows = await this.prisma.tx(market).commissionPayoutsRewardHold.groupBy({
      by: ['orderId'],
      where: {
        marketId: market.marketId,
        status: 'HELD',
        heldAt: { lt: toDate(query.before) },
        ...(query.after === null ? {} : { orderId: { gt: query.after } }),
      },
      orderBy: { orderId: 'asc' },
      take: query.limit,
    });
    return rows.map((row) => row.orderId as Id<'Order'>);
  }

  async entriesOf(market: MarketContext, sellerOrderIds: readonly Id<'SellerOrder'>[]) {
    if (sellerOrderIds.length === 0) return [];
    const rows = await this.prisma.tx(market).commissionPayoutsRewardEntry.findMany({
      where: { marketId: market.marketId, sellerOrderId: { in: [...sellerOrderIds] } },
      orderBy: [{ sellerOrderId: 'asc' }, { position: 'asc' }, { id: 'asc' }],
    });
    return rows.map((row): RewardEntry => ({
      id: row.id as Id<'CommissionRewardEntry'>,
      rewardId: row.rewardId as Id<'CommissionReward'>,
      sellerId: row.sellerId as Id<'Seller'>,
      sellerOrderId: row.sellerOrderId as Id<'SellerOrder'>,
      orderLineId: row.orderLineId as Id<'OrderLine'>,
      kind: row.kind as RewardEntryKind,
      amount: row.amount,
      position: row.position,
      refundId: row.refundId as Id<'Refund'> | null,
      recordedAt: toInstant(row.recordedAt),
    }));
  }

  async move(market: MarketContext, entries: readonly RewardEntry[]) {
    if (entries.length === 0) return;
    const tx = this.prisma.tx(market);
    // A movement written twice is an error, never skipped: the counter would move without it.
    await tx.commissionPayoutsRewardEntry.createMany({
      data: entries.map((entry) => ({
        id: entry.id,
        marketId: market.marketId,
        tenantId: market.tenantId,
        rewardId: entry.rewardId,
        sellerId: entry.sellerId,
        sellerOrderId: entry.sellerOrderId,
        orderLineId: entry.orderLineId,
        kind: entry.kind,
        amount: entry.amount,
        position: entry.position,
        refundId: entry.refundId,
        recordedAt: toDate(entry.recordedAt),
      })),
    });
    const moved = new Map<string, bigint>();
    for (const { rewardId, kind, amount } of entries) {
      const signed = kind === 'HOLD' ? amount : -amount;
      moved.set(rewardId, (moved.get(rewardId) ?? 0n) + signed);
    }
    for (const [id, amount] of [...moved].sort(([a], [b]) => (a < b ? -1 : 1))) {
      await tx.commissionPayoutsReward.updateMany({
        where: { marketId: market.marketId, id },
        data: { takenMinor: { increment: amount } },
      });
    }
  }
}
