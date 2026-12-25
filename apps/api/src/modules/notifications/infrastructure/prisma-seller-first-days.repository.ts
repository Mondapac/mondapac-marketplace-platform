import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  ApprovedSeller,
  SellerFirstDaysRepository,
} from '../application/ports/seller-first-days.repository';

const date = (at: Temporal.Instant) => new Date(at.epochMilliseconds);
const instant = (at: Date) => Temporal.Instant.fromEpochMilliseconds(at.getTime());

/** {@link SellerFirstDaysRepository} on `notifications.seller_first_days`, scoped by `marketId`. */
export class PrismaSellerFirstDaysRepository implements SellerFirstDaysRepository {
  constructor(private readonly prisma: PrismaService) {}

  async record(market: MarketContext, seller: ApprovedSeller) {
    const { count } = await this.prisma.tx(market).notificationsSellerFirstDays.createMany({
      data: [
        {
          marketId: market.marketId,
          sellerId: seller.sellerId,
          tenantId: market.tenantId,
          approvedAt: date(seller.approvedAt),
        },
      ],
      skipDuplicates: true,
    });
    return count === 1;
  }

  async firstLiveOpenFor(market: MarketContext, sellerId: Id<'Seller'>, eventId: string) {
    const row = await this.prisma.tx(market).notificationsSellerFirstDays.findFirst({
      where: { marketId: market.marketId, sellerId },
      select: { firstLiveEventId: true },
    });
    return row !== null && (row.firstLiveEventId === null || row.firstLiveEventId === eventId);
  }

  async takeFirstLive(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    eventId: string,
    at: Temporal.Instant,
  ) {
    // A retry of the same event writes the same row again, so one statement decides both cases.
    const { count } = await this.prisma.tx(market).notificationsSellerFirstDays.updateMany({
      where: {
        marketId: market.marketId,
        sellerId,
        OR: [{ firstLiveEventId: null }, { firstLiveEventId: eventId }],
      },
      data: { firstLiveEventId: eventId, firstLiveTakenAt: date(at) },
    });
    return count === 1;
  }

  async dueReminders(
    market: MarketContext,
    query: {
      readonly approvedFrom: Temporal.Instant;
      readonly approvedTo: Temporal.Instant;
      readonly after: ApprovedSeller | null;
      readonly limit: number;
    },
  ) {
    const { after } = query;
    const rows = await this.prisma.tx(market).notificationsSellerFirstDays.findMany({
      where: {
        marketId: market.marketId,
        reminderTakenAt: null,
        firstLiveTakenAt: null,
        approvedAt: { gte: date(query.approvedFrom), lt: date(query.approvedTo) },
        ...(after === null
          ? {}
          : {
              OR: [
                { approvedAt: { gt: date(after.approvedAt) } },
                { approvedAt: date(after.approvedAt), sellerId: { gt: after.sellerId } },
              ],
            }),
      },
      orderBy: [{ approvedAt: 'asc' }, { sellerId: 'asc' }],
      take: query.limit,
      select: { sellerId: true, approvedAt: true },
    });
    return rows.map((row) => ({
      sellerId: row.sellerId as Id<'Seller'>,
      approvedAt: instant(row.approvedAt),
    }));
  }

  async takeReminder(market: MarketContext, sellerId: Id<'Seller'>, at: Temporal.Instant) {
    const { count } = await this.prisma.tx(market).notificationsSellerFirstDays.updateMany({
      where: { marketId: market.marketId, sellerId, reminderTakenAt: null, firstLiveTakenAt: null },
      data: { reminderTakenAt: date(at) },
    });
    return count === 1;
  }

  async purgeApprovedBefore(market: MarketContext, cutoff: Temporal.Instant, limit: number) {
    const tx = this.prisma.tx(market);
    const expired = { marketId: market.marketId, approvedAt: { lt: date(cutoff) } };
    const rows = await tx.notificationsSellerFirstDays.findMany({
      where: expired,
      orderBy: [{ approvedAt: 'asc' }, { sellerId: 'asc' }],
      take: limit,
      select: { sellerId: true },
    });
    if (rows.length === 0) return 0;
    const { count } = await tx.notificationsSellerFirstDays.deleteMany({
      where: { ...expired, sellerId: { in: rows.map((row) => row.sellerId) } },
    });
    return count;
  }
}
