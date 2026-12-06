import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  ReviewRequest,
  ReviewRequestRepository,
  ReviewRequestStage,
} from '../application/ports/review-request.repository';

const date = (at: Temporal.Instant) => new Date(at.epochMilliseconds);
const instant = (at: Date) => Temporal.Instant.fromEpochMilliseconds(at.getTime());

/** {@link ReviewRequestRepository} on `notifications.review_requests`, scoped by `marketId`. */
export class PrismaReviewRequestRepository implements ReviewRequestRepository {
  constructor(private readonly prisma: PrismaService) {}

  async record(market: MarketContext, request: ReviewRequest, at: Temporal.Instant) {
    const { count } = await this.prisma.tx(market).notificationsReviewRequest.createMany({
      data: [
        {
          marketId: market.marketId,
          sellerOrderId: request.sellerOrderId,
          accountId: request.accountId,
          tenantId: market.tenantId,
          deliveredAt: date(request.deliveredAt),
          createdAt: date(at),
        },
      ],
      skipDuplicates: true,
    });
    return count === 1;
  }

  async due(
    market: MarketContext,
    query: {
      readonly stage: ReviewRequestStage;
      readonly deliveredFrom: Temporal.Instant;
      readonly deliveredTo: Temporal.Instant;
      readonly after: ReviewRequest | null;
      readonly limit: number;
      readonly accountIds?: readonly Id<'Account'>[];
    },
  ) {
    const after = query.after;
    const rows = await this.prisma.tx(market).notificationsReviewRequest.findMany({
      where: {
        marketId: market.marketId,
        ...(query.stage === 1 ? { firstTakenAt: null } : { secondTakenAt: null }),
        deliveredAt: { gte: date(query.deliveredFrom), lt: date(query.deliveredTo) },
        ...(query.accountIds === undefined ? {} : { accountId: { in: [...query.accountIds] } }),
        ...(after === null
          ? {}
          : {
              OR: [
                { deliveredAt: { gt: date(after.deliveredAt) } },
                {
                  deliveredAt: date(after.deliveredAt),
                  sellerOrderId: { gt: after.sellerOrderId },
                },
              ],
            }),
      },
      orderBy: [{ deliveredAt: 'asc' }, { sellerOrderId: 'asc' }],
      take: query.limit,
      select: { sellerOrderId: true, accountId: true, deliveredAt: true },
    });
    return rows.map((row) => ({
      sellerOrderId: row.sellerOrderId as Id<'SellerOrder'>,
      accountId: row.accountId as Id<'Account'>,
      deliveredAt: instant(row.deliveredAt),
    }));
  }

  async take(
    market: MarketContext,
    sellerOrderId: Id<'SellerOrder'>,
    stage: ReviewRequestStage,
    at: Temporal.Instant,
  ) {
    const { count } = await this.prisma.tx(market).notificationsReviewRequest.updateMany({
      where:
        stage === 1
          ? { marketId: market.marketId, sellerOrderId, firstTakenAt: null }
          : { marketId: market.marketId, sellerOrderId, secondTakenAt: null },
      data: stage === 1 ? { firstTakenAt: date(at) } : { secondTakenAt: date(at) },
    });
    return count === 1;
  }

  async purgeDeliveredBefore(market: MarketContext, cutoff: Temporal.Instant, limit: number) {
    const tx = this.prisma.tx(market);
    const expired = { marketId: market.marketId, deliveredAt: { lt: date(cutoff) } };
    const rows = await tx.notificationsReviewRequest.findMany({
      where: expired,
      orderBy: [{ deliveredAt: 'asc' }, { sellerOrderId: 'asc' }],
      take: limit,
      select: { sellerOrderId: true },
    });
    if (rows.length === 0) return 0;
    const { count } = await tx.notificationsReviewRequest.deleteMany({
      where: { ...expired, sellerOrderId: { in: rows.map((row) => row.sellerOrderId) } },
    });
    return count;
  }
}
