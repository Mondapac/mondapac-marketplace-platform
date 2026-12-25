import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { CustomerReadModelRepository } from '../application/ports/customer-read-models.repository';
import {
  emailSearchKey,
  type CustomerDirectoryEntry,
  type CustomerOrderFacts,
  type CustomerStatsEntry,
} from '../domain/customer-read-models';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());

/**
 * {@link CustomerReadModelRepository} on `customers.customer_directory`, `customer_stats`,
 * `customer_recent_orders` and `customer_order_marks`.
 */
export class PrismaCustomerReadModelRepository implements CustomerReadModelRepository {
  constructor(private readonly prisma: PrismaService) {}

  async upsertDirectory(
    market: MarketContext,
    entry: CustomerDirectoryEntry,
    now: Temporal.Instant,
  ): Promise<void> {
    const data = {
      email: entry.email,
      emailLower: emailSearchKey(entry.email),
      displayName: entry.displayName,
      status: entry.status,
      emailVerified: entry.emailVerified,
      signedUpAt: toDate(entry.signedUpAt),
      updatedAt: toDate(now),
    };
    // Insert when absent, then replace every field: two statements that converge whichever of two
    // concurrent writers goes first (the Market guard takes no `upsert`).
    const tx = this.prisma.tx(market);
    await tx.customersCustomerDirectory.createMany({
      data: [
        {
          marketId: market.marketId,
          tenantId: market.tenantId,
          accountId: entry.accountId,
          ...data,
        },
      ],
      skipDuplicates: true,
    });
    await tx.customersCustomerDirectory.updateMany({
      where: { marketId: market.marketId, accountId: entry.accountId },
      data,
    });
  }

  async hasDirectory(market: MarketContext, accountId: Id<'Account'>): Promise<boolean> {
    const count = await this.prisma.tx(market).customersCustomerDirectory.count({
      where: { marketId: market.marketId, accountId },
    });
    return count > 0;
  }

  async signedUpAtOf(
    market: MarketContext,
    accountId: Id<'Account'>,
  ): Promise<Temporal.Instant | null> {
    const row = await this.prisma.tx(market).customersCustomerDirectory.findFirst({
      where: { marketId: market.marketId, accountId },
      select: { signedUpAt: true },
    });
    return row === null ? null : Temporal.Instant.fromEpochMilliseconds(row.signedUpAt.getTime());
  }

  async ensureStats(
    market: MarketContext,
    accountId: Id<'Account'>,
    now: Temporal.Instant,
  ): Promise<void> {
    await this.prisma.tx(market).customersCustomerStats.createMany({
      data: [
        {
          marketId: market.marketId,
          tenantId: market.tenantId,
          accountId,
          firstOrderAt: null,
          lastOrderAt: null,
          orderCount: 0,
          spentMinor: 0n,
          currency: null,
          refundCount: 0,
          refundedMinor: 0n,
          computedAt: toDate(now),
        },
      ],
      skipDuplicates: true,
    });
  }

  async upsertStats(
    market: MarketContext,
    entry: CustomerStatsEntry,
    now: Temporal.Instant,
  ): Promise<void> {
    const data = {
      firstOrderAt: entry.firstOrderAt === null ? null : toDate(entry.firstOrderAt),
      lastOrderAt: entry.lastOrderAt === null ? null : toDate(entry.lastOrderAt),
      orderCount: entry.orderCount,
      spentMinor: entry.spentMinor,
      currency: entry.currency,
      refundCount: entry.refundCount,
      refundedMinor: entry.refundedMinor,
      computedAt: toDate(now),
    };
    const tx = this.prisma.tx(market);
    await tx.customersCustomerStats.createMany({
      data: [
        {
          marketId: market.marketId,
          tenantId: market.tenantId,
          accountId: entry.accountId,
          ...data,
        },
      ],
      skipDuplicates: true,
    });
    await tx.customersCustomerStats.updateMany({
      where: { marketId: market.marketId, accountId: entry.accountId },
      data,
    });
  }

  async recordOrderFacts(
    market: MarketContext,
    facts: CustomerOrderFacts,
    keepSince: Temporal.Instant,
  ): Promise<void> {
    const tx = this.prisma.tx(market);
    const scope = { marketId: market.marketId, accountId: facts.accountId };
    const row = { ...scope, tenantId: market.tenantId };

    const orders = await tx.customersCustomerRecentOrder.findMany({
      where: scope,
      orderBy: { rank: 'asc' },
      select: { orderedAt: true },
    });
    const same =
      orders.length === facts.orderedAt.length &&
      orders.every(
        (order, index) => order.orderedAt.getTime() === facts.orderedAt[index]!.epochMilliseconds,
      );
    if (!same) {
      await tx.customersCustomerRecentOrder.deleteMany({ where: scope });
      if (facts.orderedAt.length > 0) {
        await tx.customersCustomerRecentOrder.createMany({
          data: facts.orderedAt.map((at, index) => ({
            ...row,
            rank: index + 1,
            orderedAt: toDate(at),
          })),
        });
      }
    }

    await tx.customersCustomerOrderMark.deleteMany({
      where: { ...scope, lastOrderedAt: { lt: toDate(keepSince) } },
    });
    if (facts.marks.length === 0) return;
    const known = await tx.customersCustomerOrderMark.findMany({
      where: scope,
      select: { kind: true, key: true, lastOrderedAt: true },
    });
    const lastOf = new Map(
      known.map((mark) => [`${mark.kind}:${mark.key}`, mark.lastOrderedAt.getTime()]),
    );
    const moved = facts.marks.filter(
      (mark) =>
        (lastOf.get(`${mark.kind}:${mark.key}`) ?? -Infinity) <
        mark.lastOrderedAt.epochMilliseconds,
    );
    if (moved.length === 0) return;
    for (const kind of ['area', 'category'] as const) {
      const keys = moved.flatMap((mark) =>
        mark.kind === kind && lastOf.has(`${kind}:${mark.key}`) ? [mark.key] : [],
      );
      if (keys.length > 0) {
        await tx.customersCustomerOrderMark.deleteMany({
          where: { ...scope, kind, key: { in: keys } },
        });
      }
    }
    await tx.customersCustomerOrderMark.createMany({
      data: moved.map((mark) => ({
        ...row,
        kind: mark.kind,
        key: mark.key,
        lastOrderedAt: toDate(mark.lastOrderedAt),
      })),
    });
  }

  async dropOrderFactsBefore(market: MarketContext, before: Temporal.Instant): Promise<void> {
    const tx = this.prisma.tx(market);
    const { marketId } = market;
    await tx.customersCustomerRecentOrder.deleteMany({
      where: { marketId, orderedAt: { lt: toDate(before) } },
    });
    await tx.customersCustomerOrderMark.deleteMany({
      where: { marketId, lastOrderedAt: { lt: toDate(before) } },
    });
  }

  async lastOrderedPage(
    ...[market, window, after, limit]: Parameters<CustomerReadModelRepository['lastOrderedPage']>
  ): ReturnType<CustomerReadModelRepository['lastOrderedPage']> {
    const tx = this.prisma.tx(market);
    const { marketId } = market;
    // Through customer_stats_market_id_last_order_at_idx.
    const rows = await tx.customersCustomerStats.findMany({
      where: {
        marketId,
        lastOrderAt: { gte: toDate(window.from), lt: toDate(window.to) },
        directory: { is: { status: 'active' } },
        ...(after === null ? {} : { accountId: { gt: after } }),
      },
      select: { accountId: true, lastOrderAt: true },
      orderBy: { accountId: 'asc' },
      take: limit,
    });
    if (rows.length === 0) return [];
    const leaving = new Set(
      (
        await tx.customersAccountDeletionRequest.findMany({
          where: {
            marketId,
            accountId: { in: rows.map((row) => row.accountId) },
            status: { in: ['pending', 'executing'] },
          },
          select: { accountId: true },
        })
      ).map((row) => row.accountId),
    );
    return rows.map((row) => ({
      accountId: row.accountId as Id<'Account'>,
      lastOrderAt: toInstant(row.lastOrderAt!),
      leaving: leaving.has(row.accountId),
    }));
  }

  async findStats(
    market: MarketContext,
    accountId: Id<'Account'>,
  ): Promise<CustomerStatsEntry | null> {
    const row = await this.prisma.tx(market).customersCustomerStats.findFirst({
      where: { marketId: market.marketId, accountId },
    });
    if (row === null) return null;
    return {
      accountId,
      firstOrderAt: row.firstOrderAt === null ? null : toInstant(row.firstOrderAt),
      lastOrderAt: row.lastOrderAt === null ? null : toInstant(row.lastOrderAt),
      orderCount: row.orderCount,
      spentMinor: row.spentMinor,
      currency: row.currency,
      refundCount: row.refundCount,
      refundedMinor: row.refundedMinor,
    };
  }

  async directoryIds(market: MarketContext, after: Id<'Account'> | null, limit: number) {
    const rows = await this.prisma.tx(market).customersCustomerDirectory.findMany({
      where: { marketId: market.marketId, ...(after === null ? {} : { accountId: { gt: after } }) },
      orderBy: { accountId: 'asc' },
      take: limit,
      select: { accountId: true },
    });
    return rows.map((row) => row.accountId as Id<'Account'>);
  }

  async removeAllOf(market: MarketContext, accountId: Id<'Account'>): Promise<void> {
    const tx = this.prisma.tx(market);
    // One statement and one lock order (the sync and every phase 2 writer touch the directory row
    // first): the stats row, the group memberships, the admins' notes (already unreadable once the
    // key is destroyed), the timeline and the order facts of the rule groups go with the directory row through their foreign keys'
    // cascade. None of them can exist without a directory row.
    await tx.customersCustomerDirectory.deleteMany({
      where: { marketId: market.marketId, accountId },
    });
  }
}
