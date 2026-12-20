import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { SellerCategoryExceptionRecord } from '../application/business-activities/seller-category-exceptions';
import type { SellerCategoryExceptionRepository } from '../application/ports/seller-category-exception.repository';

const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());
const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);

interface ExceptionRow {
  readonly id: string;
  readonly sellerId: string;
  readonly categoryId: string;
  readonly reason: string;
  readonly endsAt: Date | null;
  readonly createdByAccountId: string;
  readonly createdAt: Date;
}

const recordOf = (row: ExceptionRow): SellerCategoryExceptionRecord => ({
  id: row.id as Id<'SellerCategoryException'>,
  sellerId: row.sellerId as Id<'Seller'>,
  categoryId: row.categoryId as Id<'Category'>,
  reason: row.reason,
  endsAt: row.endsAt === null ? null : toInstant(row.endsAt),
  createdByAccountId: row.createdByAccountId as Id<'Account'>,
  createdAt: toInstant(row.createdAt),
});

/**
 * {@link SellerCategoryExceptionRepository} on `catalog.category_exceptions` (unique per
 * Market, seller and category). Every query names the unit's Market.
 */
export class PrismaSellerCategoryExceptionRepository implements SellerCategoryExceptionRepository {
  constructor(private readonly prisma: PrismaService) {}

  async listForSeller(
    market: MarketContext,
    sellerId: Id<'Seller'>,
  ): Promise<readonly SellerCategoryExceptionRecord[]> {
    const rows = await this.prisma.tx(market).catalogCategoryException.findMany({
      where: { marketId: market.marketId, sellerId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    return rows.map(recordOf);
  }

  async liveCategoryIds(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    now: Temporal.Instant,
  ): Promise<readonly Id<'Category'>[]> {
    const rows = await this.prisma.tx(market).catalogCategoryException.findMany({
      where: {
        marketId: market.marketId,
        sellerId,
        OR: [{ endsAt: null }, { endsAt: { gt: toDate(now) } }],
      },
      select: { categoryId: true },
      orderBy: { categoryId: 'asc' },
    });
    return rows.map((row) => row.categoryId as Id<'Category'>);
  }

  async add(
    market: MarketContext,
    records: readonly SellerCategoryExceptionRecord[],
  ): Promise<number> {
    if (records.length === 0) return 0;
    const { count } = await this.prisma.tx(market).catalogCategoryException.createMany({
      data: records.map((record) => ({
        id: record.id,
        marketId: market.marketId,
        tenantId: market.tenantId,
        sellerId: record.sellerId,
        categoryId: record.categoryId,
        reason: record.reason,
        endsAt: record.endsAt === null ? null : toDate(record.endsAt),
        createdByAccountId: record.createdByAccountId,
        createdAt: toDate(record.createdAt),
      })),
      skipDuplicates: true,
    });
    return count;
  }

  async removeEnded(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    categoryIds: readonly Id<'Category'>[],
    now: Temporal.Instant,
  ): Promise<number> {
    if (categoryIds.length === 0) return 0;
    const { count } = await this.prisma.tx(market).catalogCategoryException.deleteMany({
      where: {
        marketId: market.marketId,
        sellerId,
        categoryId: { in: [...categoryIds] },
        endsAt: { lte: toDate(now) },
      },
    });
    return count;
  }

  async remove(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    exceptionId: Id<'SellerCategoryException'>,
  ): Promise<SellerCategoryExceptionRecord | null> {
    const tx = this.prisma.tx(market);
    const row = await tx.catalogCategoryException.findFirst({
      where: { marketId: market.marketId, sellerId, id: exceptionId },
    });
    if (row === null) return null;
    const { count } = await tx.catalogCategoryException.deleteMany({
      where: { marketId: market.marketId, sellerId, id: exceptionId },
    });
    return count === 1 ? recordOf(row) : null;
  }
}
