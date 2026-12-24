import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { Prisma } from '../../../generated/prisma/client';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  ReviewEntry,
  ReviewQueueRepository,
  ReviewReason,
  ReviewSearch,
  ReviewStatus,
} from '../application/ports/review-queue.repository';
import type { RejectionReason, ReviewRejection } from '../domain/review-rejection';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const fromDate = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());

interface Row {
  readonly id: string;
  readonly promotionId: string;
  readonly sellerId: string;
  readonly reason: string;
  readonly status: string;
  readonly openedAt: Date;
  readonly decidedAt: Date | null;
  readonly rejectionReason: string | null;
  readonly rejectionNote: string | null;
}

const rejectionOf = (
  row: Pick<Row, 'rejectionReason' | 'rejectionNote'>,
): ReviewRejection | null =>
  row.rejectionReason === null
    ? null
    : { reason: row.rejectionReason as RejectionReason, note: row.rejectionNote };

const toEntry = (row: Row): ReviewEntry => ({
  id: row.id as Id<'PromotionReview'>,
  promotionId: row.promotionId as Id<'Promotion'>,
  sellerId: row.sellerId as Id<'Seller'>,
  reason: row.reason as ReviewReason,
  status: row.status as ReviewStatus,
  openedAt: fromDate(row.openedAt),
  decidedAt: row.decidedAt === null ? null : fromDate(row.decidedAt),
  rejection: rejectionOf(row),
});

/** The most open promotions the "needs review" tab names; the queue is far smaller. */
const OPEN_SUMMARY_IDS = 1000;

/** The search's filters; the Market is at the top, where the persistence guard looks for it. */
function whereOf(
  market: MarketContext,
  search: ReviewSearch,
  status: ReviewStatus | null,
): Prisma.PromotionsReviewWhereInput {
  const promotion: Prisma.PromotionsPromotionWhereInput[] = [];
  if (search.types.length > 0) promotion.push({ type: { in: [...search.types] } });
  if (search.text !== null) {
    promotion.push({
      OR: [
        { name: { contains: search.text, mode: 'insensitive' } },
        { code: { startsWith: search.text.toUpperCase() } },
      ],
    });
  }
  return {
    marketId: market.marketId,
    ...(status === null ? {} : { status }),
    ...(search.reasons.length > 0 ? { reason: { in: [...search.reasons] } } : {}),
    ...(search.sellerId === null ? {} : { sellerId: search.sellerId }),
    ...(search.onlyIds === null ? {} : { id: { in: [...search.onlyIds] } }),
    ...(promotion.length > 0 ? { promotion: { AND: promotion } } : {}),
  };
}

function orderOf(search: ReviewSearch): Prisma.PromotionsReviewOrderByWithRelationInput[] {
  const direction = search.descending ? 'desc' : 'asc';
  // The id breaks ties, so a page boundary never repeats or skips a row.
  return [
    search.sort === 'STARTS'
      ? { promotion: { startsAt: direction } }
      : search.sort === 'DECIDED'
        ? { decidedAt: { sort: direction, nulls: 'last' } }
        : { openedAt: direction },
    { id: direction },
  ];
}

/** {@link ReviewQueueRepository} on `promotions.promotion_reviews`, scoped by `marketId`. */
export class PrismaReviewQueueRepository implements ReviewQueueRepository {
  constructor(private readonly prisma: PrismaService) {}

  async open(market: MarketContext, entry: ReviewEntry): Promise<void> {
    const tx = this.prisma.tx(market);
    // A promotion has at most one OPEN entry (a partial unique index): the seller changing it
    // again moves that entry to the new reason and time instead of being dropped.
    const moved = await tx.promotionsReview.updateMany({
      where: { marketId: market.marketId, promotionId: entry.promotionId, status: 'OPEN' },
      data: { reason: entry.reason, openedAt: toDate(entry.openedAt) },
    });
    if (moved.count > 0) return;
    await tx.promotionsReview.createMany({
      data: [
        {
          id: entry.id,
          marketId: market.marketId,
          tenantId: market.tenantId,
          promotionId: entry.promotionId,
          sellerId: entry.sellerId,
          reason: entry.reason,
          status: 'OPEN',
          openedAt: toDate(entry.openedAt),
        },
      ],
    });
  }

  async find(market: MarketContext, id: Id<'PromotionReview'>): Promise<ReviewEntry | null> {
    const row = await this.prisma
      .tx(market)
      .promotionsReview.findFirst({ where: { marketId: market.marketId, id } });
    return row === null ? null : toEntry(row);
  }

  async listOpen(market: MarketContext, limit: number): Promise<readonly ReviewEntry[]> {
    const rows = await this.prisma.tx(market).promotionsReview.findMany({
      where: { marketId: market.marketId, status: 'OPEN' },
      orderBy: [{ openedAt: 'asc' }, { id: 'asc' }],
      take: limit,
    });
    return rows.map(toEntry);
  }

  async openSummary(market: MarketContext): Promise<{
    readonly count: number;
    readonly promotionIds: readonly Id<'Promotion'>[];
  }> {
    const tx = this.prisma.tx(market);
    const where = { marketId: market.marketId, status: 'OPEN' };
    const count = await tx.promotionsReview.count({ where });
    const rows = await tx.promotionsReview.findMany({
      where,
      select: { promotionId: true },
      orderBy: [{ openedAt: 'asc' }, { id: 'asc' }],
      take: OPEN_SUMMARY_IDS,
    });
    return { count, promotionIds: rows.map((row) => row.promotionId as Id<'Promotion'>) };
  }

  async decide(
    market: MarketContext,
    id: Id<'PromotionReview'>,
    status: 'APPROVED' | 'REJECTED',
    at: Temporal.Instant,
    by: Id<'Account'>,
    rejection: ReviewRejection | null,
  ): Promise<void> {
    await this.prisma.tx(market).promotionsReview.updateMany({
      where: { marketId: market.marketId, id, status: 'OPEN' },
      data: {
        status,
        decidedAt: toDate(at),
        decidedByAccountId: by,
        rejectionReason: rejection?.reason ?? null,
        rejectionNote: rejection?.note ?? null,
      },
    });
  }

  async search(market: MarketContext, search: ReviewSearch) {
    const tx = this.prisma.tx(market);
    const where = whereOf(market, search, search.status);
    const total = await tx.promotionsReview.count({ where });
    const rows = await tx.promotionsReview.findMany({
      where,
      orderBy: orderOf(search),
      skip: search.offset,
      take: search.limit,
    });
    return { entries: rows.map(toEntry), total };
  }

  async countByStatus(
    market: MarketContext,
    search: ReviewSearch,
  ): Promise<ReadonlyMap<ReviewStatus, number>> {
    const rows = await this.prisma.tx(market).promotionsReview.groupBy({
      by: ['status'],
      where: whereOf(market, search, null),
      _count: { _all: true },
    });
    return new Map(rows.map((row) => [row.status as ReviewStatus, row._count._all]));
  }

  async sellers(market: MarketContext, limit: number): Promise<readonly Id<'Seller'>[]> {
    const rows = await this.prisma.tx(market).promotionsReview.groupBy({
      by: ['sellerId'],
      where: { marketId: market.marketId },
      orderBy: { sellerId: 'asc' },
      take: limit,
    });
    return rows.map((row) => row.sellerId as Id<'Seller'>);
  }

  async openOf(
    market: MarketContext,
    promotionIds: readonly Id<'Promotion'>[],
  ): Promise<ReadonlyMap<Id<'Promotion'>, Id<'PromotionReview'>>> {
    if (promotionIds.length === 0) return new Map();
    const rows = await this.prisma.tx(market).promotionsReview.findMany({
      where: { marketId: market.marketId, promotionId: { in: [...promotionIds] }, status: 'OPEN' },
      select: { id: true, promotionId: true },
    });
    return new Map(
      rows.map((row) => [row.promotionId as Id<'Promotion'>, row.id as Id<'PromotionReview'>]),
    );
  }

  async rejectionsOf(
    market: MarketContext,
    promotionIds: readonly Id<'Promotion'>[],
  ): Promise<ReadonlyMap<Id<'Promotion'>, ReviewRejection>> {
    if (promotionIds.length === 0) return new Map();
    const rows = await this.prisma.tx(market).promotionsReview.findMany({
      where: {
        marketId: market.marketId,
        promotionId: { in: [...promotionIds] },
        status: 'REJECTED',
      },
      select: { promotionId: true, rejectionReason: true, rejectionNote: true },
      orderBy: [{ decidedAt: 'asc' }, { id: 'asc' }],
    });
    const found = new Map<Id<'Promotion'>, ReviewRejection>();
    for (const row of rows) {
      const rejection = rejectionOf(row);
      if (rejection !== null) found.set(row.promotionId as Id<'Promotion'>, rejection);
    }
    return found;
  }
}
