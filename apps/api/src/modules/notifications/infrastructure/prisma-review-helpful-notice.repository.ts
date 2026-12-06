import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  ReviewHelpfulNoticeRepository,
  ReviewHelpfulNotified,
} from '../application/ports/review-helpful-notice.repository';

const date = (at: Temporal.Instant) => new Date(at.epochMilliseconds);
const instant = (at: Date) => Temporal.Instant.fromEpochMilliseconds(at.getTime());

/** {@link ReviewHelpfulNoticeRepository} on `notifications.review_helpful_notices`. */
export class PrismaReviewHelpfulNoticeRepository implements ReviewHelpfulNoticeRepository {
  constructor(private readonly prisma: PrismaService) {}

  async notified(market: MarketContext, reviewIds: readonly Id<'ProductReview'>[]) {
    const found = new Map<Id<'ProductReview'>, ReviewHelpfulNotified>();
    if (reviewIds.length === 0) return found;
    const rows = await this.prisma.tx(market).notificationsReviewHelpfulNotice.findMany({
      where: { marketId: market.marketId, reviewId: { in: [...reviewIds] } },
      select: { reviewId: true, notifiedCount: true, notifiedAt: true },
    });
    for (const row of rows) {
      found.set(row.reviewId as Id<'ProductReview'>, {
        count: row.notifiedCount,
        at: instant(row.notifiedAt),
      });
    }
    return found;
  }

  async record(
    market: MarketContext,
    reviewId: Id<'ProductReview'>,
    count: number,
    at: Temporal.Instant,
    notBefore: Temporal.Instant,
  ) {
    const tx = this.prisma.tx(market);
    const inserted = await tx.notificationsReviewHelpfulNotice.createMany({
      data: [
        {
          marketId: market.marketId,
          reviewId,
          tenantId: market.tenantId,
          notifiedCount: count,
          notifiedAt: date(at),
        },
      ],
      skipDuplicates: true,
    });
    if (inserted.count === 1) return true;
    // Told before: move on only when that was a smaller count, at or before `notBefore`, so two
    // overlapping runs tell the buyer once.
    const { count: updated } = await tx.notificationsReviewHelpfulNotice.updateMany({
      where: {
        marketId: market.marketId,
        reviewId,
        notifiedCount: { lt: count },
        notifiedAt: { lte: date(notBefore) },
      },
      data: { notifiedCount: count, notifiedAt: date(at) },
    });
    return updated === 1;
  }
}
