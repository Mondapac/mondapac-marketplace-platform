import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { WorkQueueCount } from '../../../platform/work-queue/work-queue-count';
import { ILLNESS_DISPUTED } from '../domain/disputed-illness';
import type { ReviewsWorkQueueCountReader } from '../application/ports/work-queue-count.reader';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);

/**
 * {@link ReviewsWorkQueueCountReader} over Prisma: one aggregate and one count, ids and times only
 * (never review text). The unanswered reviews are the seller Reviews list's `unanswered` view (the
 * same `where`: published, no published reply of this seller), on the partial index
 * `product_reviews_seller_published_idx` with the replies' (market_id, review_id) index.
 */
export class PrismaReviewsWorkQueueCountReader implements ReviewsWorkQueueCountReader {
  constructor(private readonly prisma: PrismaService) {}

  async sellerUnanswered(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    staleBefore: Temporal.Instant,
  ): Promise<WorkQueueCount> {
    const reviews = this.prisma.tx(market).reviewsProductReview;
    const where = {
      marketId: market.marketId,
      sellerId,
      status: 'published',
      replies: { none: { sellerId, status: 'published' } },
    };
    const [all, overdue] = await Promise.all([
      reviews.aggregate({ where, _count: { _all: true }, _min: { publishedAt: true } }),
      reviews.count({ where: { ...where, publishedAt: { lt: toDate(staleBefore) } } }),
    ]);
    const count = all._count._all;
    const oldest = all._min.publishedAt;
    return {
      count,
      overdue,
      oldestAt:
        count === 0 || oldest === null
          ? null
          : Temporal.Instant.fromEpochMilliseconds(oldest.getTime()),
    };
  }

  async moderationHeld(
    market: MarketContext,
    staleBefore: Temporal.Instant,
  ): Promise<WorkQueueCount> {
    const reviews = this.prisma.tx(market).reviewsProductReview;
    const where = { marketId: market.marketId, status: 'held', checkDueAt: null };
    const [all, overdue] = await Promise.all([
      reviews.aggregate({ where, _count: { _all: true }, _min: { createdAt: true } }),
      reviews.count({ where: { ...where, createdAt: { lt: toDate(staleBefore) } } }),
    ]);
    return answer(all._count._all, all._min.createdAt, overdue);
  }

  async moderationReported(
    market: MarketContext,
    staleBefore: Temporal.Instant,
  ): Promise<WorkQueueCount> {
    const tx = this.prisma.tx(market);
    // The Reported tab's own condition (`tabWhere('reported')`): a live review with an open report.
    const where = {
      marketId: market.marketId,
      status: { in: ['published', 'held', 'hidden'] },
      checkDueAt: null,
      reports: { some: { status: 'open' } },
    };
    const [count, oldest, overdue] = await Promise.all([
      tx.reviewsProductReview.count({ where }),
      tx.reviewsReport.aggregate({
        where: { marketId: market.marketId, status: 'open', review: { checkDueAt: null } },
        _min: { createdAt: true },
      }),
      tx.reviewsProductReview.count({
        where: {
          ...where,
          // Every open report of the review is older than the limit: its oldest one is.
          reports: { some: { status: 'open', createdAt: { lt: toDate(staleBefore) } } },
        },
      }),
    ]);
    return answer(count, oldest._min.createdAt, overdue);
  }

  async moderationDisputed(market: MarketContext, now: Temporal.Instant): Promise<WorkQueueCount> {
    const tx = this.prisma.tx(market);
    const where = { marketId: market.marketId, checkDueAt: { not: null } };
    const [count, overdue, waiting] = await Promise.all([
      tx.reviewsProductReview.count({ where }),
      tx.reviewsProductReview.count({ where: { ...where, checkDueAt: { lt: toDate(now) } } }),
      // The first to be due was hidden first, or the hours changed since: close enough for an age.
      tx.reviewsProductReview.findFirst({
        where,
        orderBy: { checkDueAt: 'asc' },
        select: {
          moderationActions: {
            where: { action: 'hold', reasonCode: ILLNESS_DISPUTED },
            orderBy: { createdAt: 'desc' },
            take: 1,
            select: { createdAt: true },
          },
        },
      }),
    ]);
    return answer(count, waiting?.moderationActions[0]?.createdAt ?? null, overdue);
  }
}

const answer = (count: number, oldest: Date | null, overdue: number): WorkQueueCount => ({
  count,
  overdue,
  oldestAt:
    count === 0 || oldest === null
      ? null
      : Temporal.Instant.fromEpochMilliseconds(oldest.getTime()),
});
