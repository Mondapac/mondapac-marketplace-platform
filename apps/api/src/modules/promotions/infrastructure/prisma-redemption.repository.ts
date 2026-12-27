import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import {
  RedemptionTakenError,
  type CustomerUsage,
  type RedemptionRepository,
  type UsageCursor,
  type UsageDelta,
} from '../application/ports/redemption.repository';
import { LockContendedError } from '../application/ports/promotion.repository';
import { codeKindOf, discountCostOf, type DiscountCostTotals } from '../domain/discount-cost';
import type { BuyerUse } from '../domain/person-worth';
import type { SystemPurpose } from '../domain/promotion';
import { ORDER_KEY } from '../domain/redemption';
import type {
  RedemptionKind,
  RedemptionRecord,
  RedemptionSellerShare,
  RedemptionStatus,
  ReleaseReason,
} from '../domain/redemption';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const fromDate = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());

interface Row {
  readonly id: string;
  readonly orderId: string;
  readonly promotionKey: string;
  readonly promotionId: string | null;
  readonly kind: string;
  readonly customerAccountId: string | null;
  readonly codeHash: string | null;
  readonly currency: string | null;
  readonly amountMinor: bigint;
  readonly sellerShareMinor: bigint;
  readonly platformShareMinor: bigint;
  readonly units: number | null;
  readonly budgetMonth: string | null;
  readonly status: string;
  readonly releaseReason: string | null;
  readonly reservedAt: Date;
  readonly confirmedAt: Date | null;
  readonly releasedAt: Date | null;
}

const toRecord = (row: Row): RedemptionRecord => ({
  id: row.id,
  orderId: row.orderId,
  promotionKey: row.promotionKey,
  promotionId: row.promotionId,
  kind: row.kind as RedemptionKind,
  customerAccountId: row.customerAccountId,
  codeHash: row.codeHash,
  currency: row.currency,
  amount: row.amountMinor,
  sellerShare: row.sellerShareMinor,
  platformShare: row.platformShareMinor,
  units: row.units,
  budgetMonth: row.budgetMonth,
  status: row.status as RedemptionStatus,
  releaseReason: row.releaseReason as ReleaseReason | null,
  reservedAt: fromDate(row.reservedAt),
  confirmedAt: row.confirmedAt === null ? null : fromDate(row.confirmedAt),
  releasedAt: row.releasedAt === null ? null : fromDate(row.releasedAt),
});

const byId = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** {@link RedemptionRepository} on `promotions.redemptions`, `promotion_usage` and the codes. */
export class PrismaRedemptionRepository implements RedemptionRepository {
  constructor(private readonly prisma: PrismaService) {}

  async forOrder(
    market: MarketContext,
    orderId: Id<'Order'>,
  ): Promise<readonly RedemptionRecord[]> {
    const rows = await this.prisma.tx(market).promotionsRedemption.findMany({
      where: { marketId: market.marketId, orderId },
      orderBy: { promotionKey: 'asc' },
    });
    return rows.map(toRecord);
  }

  async insertMany(market: MarketContext, records: readonly RedemptionRecord[]): Promise<void> {
    if (records.length === 0) return;
    // ON CONFLICT DO NOTHING keeps the transaction usable; a row that was not written means the
    // order has rows already, and the throw rolls the unit back.
    const written = await this.prisma.tx(market).promotionsRedemption.createMany({
      skipDuplicates: true,
      data: records.map((record) => ({
        id: record.id,
        marketId: market.marketId,
        tenantId: market.tenantId,
        orderId: record.orderId,
        promotionKey: record.promotionKey,
        promotionId: record.promotionId,
        kind: record.kind,
        customerAccountId: record.customerAccountId,
        codeHash: record.codeHash,
        currency: record.currency,
        amountMinor: record.amount,
        sellerShareMinor: record.sellerShare,
        platformShareMinor: record.platformShare,
        units: record.units,
        budgetMonth: record.budgetMonth,
        status: record.status,
        releaseReason: record.releaseReason,
        reservedAt: toDate(record.reservedAt),
        confirmedAt: record.confirmedAt === null ? null : toDate(record.confirmedAt),
        releasedAt: record.releasedAt === null ? null : toDate(record.releasedAt),
      })),
    });
    if (written.count !== records.length) throw new RedemptionTakenError();
  }

  async insertSellerShares(
    market: MarketContext,
    order: { readonly orderId: string; readonly currency: string },
    shares: readonly RedemptionSellerShare[],
    at: Temporal.Instant,
  ): Promise<void> {
    if (shares.length === 0) return;
    await this.prisma.tx(market).promotionsRedemptionSellerShare.createMany({
      data: shares.map((share) => ({
        marketId: market.marketId,
        tenantId: market.tenantId,
        orderId: order.orderId,
        promotionKey: share.promotionKey,
        sellerId: share.sellerId,
        onDelivery: share.onDelivery,
        currency: order.currency,
        amountMinor: share.amount,
        sellerShareMinor: share.sellerShare,
        platformShareMinor: share.platformShare,
        recordedAt: toDate(at),
      })),
    });
  }

  async markReleased(
    market: MarketContext,
    orderId: Id<'Order'>,
    id: string,
    reason: ReleaseReason,
    at: Temporal.Instant,
  ): Promise<void> {
    await this.prisma.tx(market).promotionsRedemption.createMany({
      skipDuplicates: true,
      data: [
        {
          id,
          marketId: market.marketId,
          tenantId: market.tenantId,
          orderId,
          promotionKey: ORDER_KEY,
          promotionId: null,
          kind: 'ORDER',
          customerAccountId: null,
          codeHash: null,
          currency: null,
          amountMinor: 0n,
          sellerShareMinor: 0n,
          platformShareMinor: 0n,
          units: null,
          budgetMonth: null,
          status: 'RELEASED',
          releaseReason: reason,
          reservedAt: toDate(at),
          confirmedAt: null,
          releasedAt: toDate(at),
        },
      ],
    });
  }

  async customerFirstOrders(
    market: MarketContext,
    customerAccountId: Id<'Account'>,
  ): Promise<number> {
    return this.prisma.tx(market).promotionsRedemption.count({
      where: {
        marketId: market.marketId,
        customerAccountId,
        kind: 'FIRST_ORDER',
        status: { not: 'RELEASED' },
      },
    });
  }

  async confirm(
    market: MarketContext,
    orderId: Id<'Order'>,
    at: Temporal.Instant,
  ): Promise<number> {
    const tx = this.prisma.tx(market);
    const rows = await tx.promotionsRedemption.findMany({
      where: { marketId: market.marketId, orderId, status: 'RESERVED' },
      orderBy: { promotionKey: 'asc' },
      select: { id: true },
    });
    let count = 0;
    for (const row of rows) {
      const moved = await tx.promotionsRedemption.updateMany({
        where: { marketId: market.marketId, id: row.id, status: 'RESERVED' },
        data: { status: 'CONFIRMED', confirmedAt: toDate(at) },
      });
      count += moved.count;
    }
    return count;
  }

  async release(
    market: MarketContext,
    orderId: Id<'Order'>,
    reason: ReleaseReason,
    at: Temporal.Instant,
    includeConfirmed: boolean,
  ): Promise<readonly RedemptionRecord[]> {
    const tx = this.prisma.tx(market);
    const statuses = includeConfirmed ? ['RESERVED', 'CONFIRMED'] : ['RESERVED'];
    const rows = await tx.promotionsRedemption.findMany({
      where: { marketId: market.marketId, orderId, status: { in: statuses } },
      orderBy: { promotionKey: 'asc' },
    });
    if (rows.length === 0) return [];
    // Each row moves only while it still holds, checked again under its lock: a row confirmed
    // meanwhile is still released, and a row another unit released is not counted, so its
    // counters are never given back twice.
    const released: RedemptionRecord[] = [];
    for (const row of rows) {
      const moved = await tx.promotionsRedemption.updateMany({
        where: { marketId: market.marketId, id: row.id, status: { in: statuses } },
        data: { status: 'RELEASED', releaseReason: reason, releasedAt: toDate(at) },
      });
      if (moved.count === 1) released.push(toRecord(row));
    }
    return released;
  }

  async lockUsage(
    market: MarketContext,
    promotionIds: readonly Id<'Promotion'>[],
    at: Temporal.Instant,
  ): Promise<void> {
    const tx = this.prisma.tx(market);
    const sorted = [...new Set(promotionIds)].sort(byId);
    if (sorted.length === 0) return;
    // ON CONFLICT DO NOTHING: the usual case (the row exists) changes nothing and aborts nothing.
    await tx.promotionsUsage.createMany({
      data: sorted.map((promotionId) => ({
        marketId: market.marketId,
        tenantId: market.tenantId,
        promotionId,
        usesCount: 0,
        spentMinor: 0n,
        sellerShareMinor: 0n,
        platformShareMinor: 0n,
        updatedAt: toDate(at),
      })),
      skipDuplicates: true,
    });
    // The client sends no raw SQL: an update that adds zero takes the row lock and changes nothing.
    for (const promotionId of sorted) {
      const locked = await tx.promotionsUsage.updateMany({
        where: { marketId: market.marketId, promotionId },
        data: { usesCount: { increment: 0 } },
      });
      if (locked.count !== 1) throw new Error('promotions.usage row missing');
    }
  }

  async lockMarket(market: MarketContext): Promise<boolean> {
    const tx = this.prisma.tx(market);
    for (let attempt = 0; attempt < 5; attempt++) {
      const row = await tx.promotionsMarketSetting.findFirst({
        where: { marketId: market.marketId },
      });
      if (row === null) return false;
      const locked = await tx.promotionsMarketSetting.updateMany({
        where: { marketId: market.marketId, updatedAt: row.updatedAt },
        data: { updatedAt: row.updatedAt },
      });
      if (locked.count === 1) return true;
    }
    throw new LockContendedError('promotions.market');
  }

  async addUsage(
    market: MarketContext,
    deltas: readonly UsageDelta[],
    at: Temporal.Instant,
  ): Promise<void> {
    const tx = this.prisma.tx(market);
    for (const delta of [...deltas].sort((a, b) => byId(a.promotionId, b.promotionId))) {
      const moved = await tx.promotionsUsage.updateMany({
        where: { marketId: market.marketId, promotionId: delta.promotionId },
        data: {
          usesCount: { increment: delta.uses },
          spentMinor: { increment: delta.spent },
          sellerShareMinor: { increment: delta.sellerShare },
          platformShareMinor: { increment: delta.platformShare },
          updatedAt: toDate(at),
        },
      });
      if (moved.count !== 1) throw new Error('promotions.usage row missing');
    }
  }

  async customerUses(
    market: MarketContext,
    customerAccountId: Id<'Account'>,
    promotionIds: readonly Id<'Promotion'>[],
  ): Promise<ReadonlyMap<Id<'Promotion'>, number>> {
    if (promotionIds.length === 0) return new Map();
    const groups = await this.prisma.tx(market).promotionsRedemption.groupBy({
      by: ['promotionId'],
      where: {
        marketId: market.marketId,
        customerAccountId,
        promotionId: { in: [...promotionIds] },
        status: { not: 'RELEASED' },
      },
      _count: { _all: true },
    });
    return new Map(
      groups.flatMap((group) =>
        group.promotionId === null
          ? []
          : [[group.promotionId as Id<'Promotion'>, group._count._all] as const],
      ),
    );
  }

  async unitsSold(
    market: MarketContext,
    promotionIds: readonly Id<'Promotion'>[],
  ): Promise<ReadonlyMap<Id<'Promotion'>, number>> {
    if (promotionIds.length === 0) return new Map();
    const groups = await this.prisma.tx(market).promotionsRedemption.groupBy({
      by: ['promotionId'],
      where: {
        marketId: market.marketId,
        promotionId: { in: [...promotionIds] },
        status: { not: 'RELEASED' },
        units: { not: null },
      },
      _sum: { units: true },
    });
    const sold = new Map<Id<'Promotion'>, number>(promotionIds.map((id) => [id, 0]));
    for (const group of groups) {
      if (group.promotionId !== null) {
        sold.set(group.promotionId as Id<'Promotion'>, group._sum.units ?? 0);
      }
    }
    return sold;
  }

  async firstOrderSpent(market: MarketContext, budgetMonth: string): Promise<bigint> {
    const sum = await this.prisma.tx(market).promotionsRedemption.aggregate({
      where: {
        marketId: market.marketId,
        kind: 'FIRST_ORDER',
        budgetMonth,
        status: { not: 'RELEASED' },
      },
      _sum: { amountMinor: true },
    });
    return sum._sum.amountMinor ?? 0n;
  }

  async claimCode(
    market: MarketContext,
    codeHash: string,
    orderId: Id<'Order'>,
    customerAccountId: Id<'Account'>,
    at: Temporal.Instant,
  ): Promise<boolean> {
    const tx = this.prisma.tx(market);
    const { marketId } = market;
    // The client sends no raw SQL: an update that adds zero takes the row lock and changes nothing.
    // Two orders that want the last use queue here, and the second reads what the first left.
    const locked = await tx.promotionsBatchCode.updateMany({
      where: { marketId, codeHash },
      data: { uses: { increment: 0 } },
    });
    if (locked.count !== 1) return false;
    const held = await tx.promotionsCodeUse.findFirst({ where: { marketId, orderId } });
    if (held !== null) return held.codeHash === codeHash && held.status !== 'RELEASED';
    const code = await tx.promotionsBatchCode.findFirstOrThrow({
      where: { marketId, codeHash },
      include: { couponGrant: true, savedBy: { where: { exclusive: true } } },
    });
    if (code.uses >= code.maxUses) return false;
    const coupon = code.couponGrant;
    if (
      coupon !== null &&
      (coupon.customerAccountId !== customerAccountId || coupon.cancelledAt !== null)
    ) {
      return false;
    }
    // Tied to the account that added it, whatever the price was asked with.
    if (code.savedBy.some((saved) => saved.customerAccountId !== customerAccountId)) return false;
    const own = await tx.promotionsCodeUse.count({
      where: { marketId, codeHash, customerAccountId, status: { not: 'RELEASED' } },
    });
    if (own >= code.maxUsesPerAccount) return false;
    await tx.promotionsCodeUse.create({
      data: {
        marketId,
        tenantId: market.tenantId,
        orderId,
        codeHash,
        customerAccountId,
        status: 'RESERVED',
        reservedAt: toDate(at),
      },
    });
    await tx.promotionsBatchCode.updateMany({
      where: { marketId, codeHash },
      data: { uses: { increment: 1 } },
    });
    return true;
  }

  async confirmCodeUse(
    market: MarketContext,
    orderId: Id<'Order'>,
    at: Temporal.Instant,
  ): Promise<void> {
    await this.prisma.tx(market).promotionsCodeUse.updateMany({
      where: { marketId: market.marketId, orderId, status: 'RESERVED' },
      data: { status: 'CONFIRMED', confirmedAt: toDate(at) },
    });
  }

  async unclaimCode(
    market: MarketContext,
    codeHash: string,
    orderId: Id<'Order'>,
    at: Temporal.Instant,
  ): Promise<void> {
    const tx = this.prisma.tx(market);
    const released = await tx.promotionsCodeUse.updateMany({
      where: { marketId: market.marketId, orderId, codeHash, status: { not: 'RELEASED' } },
      data: { status: 'RELEASED', releasedAt: toDate(at) },
    });
    if (released.count === 0) return;
    await tx.promotionsBatchCode.updateMany({
      where: { marketId: market.marketId, codeHash },
      data: { uses: { decrement: 1 } },
    });
  }

  async staleReservations(
    market: MarketContext,
    before: Temporal.Instant,
    limit: number,
    after: Id<'Order'> | null,
  ): Promise<readonly Id<'Order'>[]> {
    // Grouped in the database (a Prisma `distinct` runs in memory and would read every row).
    const groups = await this.prisma.tx(market).promotionsRedemption.groupBy({
      by: ['orderId'],
      where: {
        marketId: market.marketId,
        status: 'RESERVED',
        reservedAt: { lt: toDate(before) },
        ...(after === null ? {} : { orderId: { gt: after } }),
      },
      orderBy: { orderId: 'asc' },
      take: limit,
    });
    return groups.map((group) => group.orderId as Id<'Order'>);
  }

  async forCustomer(
    market: MarketContext,
    customerAccountId: Id<'Account'>,
    limit: number,
    after: UsageCursor | null,
  ): Promise<readonly CustomerUsage[]> {
    // Through redemptions_customer_newest_idx (market, customer, reserved_at DESC, id DESC).
    const rows = await this.prisma.tx(market).promotionsRedemption.findMany({
      where: {
        marketId: market.marketId,
        customerAccountId,
        kind: { not: 'ORDER' },
        ...(after === null
          ? {}
          : {
              // The redundant bound gives the index scan its start; the OR is the exact keyset.
              reservedAt: { lte: toDate(after.reservedAt) },
              OR: [
                { reservedAt: { lt: toDate(after.reservedAt) } },
                { reservedAt: toDate(after.reservedAt), id: { lt: after.id } },
              ],
            }),
      },
      orderBy: [{ reservedAt: 'desc' }, { id: 'desc' }],
      take: limit,
      include: { promotion: { select: { name: true } } },
    });
    return rows.map((row) => ({
      record: toRecord(row),
      promotionName: row.promotion?.name ?? null,
    }));
  }

  async discountCost(
    market: MarketContext,
    currency: string,
    window: { readonly from: Temporal.Instant; readonly to: Temporal.Instant },
  ): Promise<DiscountCostTotals> {
    // Through redemptions_confirmed_idx (market, confirmed_at) WHERE confirmed_at IS NOT NULL: a
    // range scan of the window's confirmed rows, head rows included (they count the orders); one
    // group per kind and per promotion used in the window comes back, by status. The tenant and
    // currency are filters on those rows.
    const tx = this.prisma.tx(market);
    const groups = await tx.promotionsRedemption.groupBy({
      by: ['kind', 'status', 'promotionId'],
      where: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        currency,
        confirmedAt: { gte: toDate(window.from), lt: toDate(window.to) },
      },
      _count: { _all: true },
      _sum: { amountMinor: true, platformShareMinor: true, sellerShareMinor: true },
    });
    const used = [...new Set(groups.flatMap((group) => group.promotionId ?? []))];
    const kinds = new Map(
      used.length === 0
        ? []
        : (
            await tx.promotionsPromotion.findMany({
              where: { marketId: market.marketId, id: { in: used } },
              select: { id: true, type: true, systemPurpose: true },
            })
          ).map((row) => [row.id, codeKindOf(row.type, row.systemPurpose as SystemPurpose | null)]),
    );
    return discountCostOf(
      groups.map((group) => ({
        kind: group.kind as RedemptionKind,
        code: group.promotionId === null ? null : (kinds.get(group.promotionId) ?? null),
        status: group.status as RedemptionStatus,
        rows: group._count._all,
        amount: group._sum.amountMinor ?? 0n,
        platformShare: group._sum.platformShareMinor ?? 0n,
        sellerShare: group._sum.sellerShareMinor ?? 0n,
      })),
    );
  }

  async usesByCustomer(
    market: MarketContext,
    promotionIds: readonly Id<'Promotion'>[],
  ): Promise<ReadonlyMap<Id<'Promotion'>, readonly BuyerUse[]>> {
    if (promotionIds.length === 0) return new Map();
    // Through redemptions_customer_live_idx (market, promotion, customer).
    const groups = await this.prisma.tx(market).promotionsRedemption.groupBy({
      by: ['promotionId', 'customerAccountId'],
      where: {
        marketId: market.marketId,
        promotionId: { in: [...promotionIds] },
        status: { in: ['RESERVED', 'CONFIRMED'] },
      },
      _count: { _all: true },
      _sum: { platformShareMinor: true },
    });
    const uses = new Map<Id<'Promotion'>, BuyerUse[]>();
    for (const group of groups) {
      const id = group.promotionId as Id<'Promotion'>;
      const use = { receivedMinor: group._sum.platformShareMinor ?? 0n, uses: group._count._all };
      const known = uses.get(id);
      if (known === undefined) uses.set(id, [use]);
      else known.push(use);
    }
    return uses;
  }
}
