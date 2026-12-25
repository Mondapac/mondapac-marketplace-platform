import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  PointsChangeNoticeKey,
  PointsChangeNoticeRepository,
} from '../application/ports/points-change-notice.repository';
import type { NoticeRecord } from '../domain/points-change-notice';

const date = (at: Temporal.Instant) => new Date(at.epochMilliseconds);
const instant = (at: Date) => Temporal.Instant.fromEpochMilliseconds(at.getTime());
const whereOf = (market: MarketContext, key: PointsChangeNoticeKey) => ({
  marketId: market.marketId,
  programVersion: key.version,
  accountId: key.accountId,
});

/** {@link PointsChangeNoticeRepository} on `notifications.points_change_notices`, by `marketId`. */
export class PrismaPointsChangeNoticeRepository implements PointsChangeNoticeRepository {
  constructor(private readonly prisma: PrismaService) {}

  async recordsOf(market: MarketContext, version: number, accountIds: readonly Id<'Account'>[]) {
    const rows = await this.prisma.tx(market).notificationsPointsChangeNotice.findMany({
      where: {
        marketId: market.marketId,
        programVersion: version,
        accountId: { in: [...accountIds] },
      },
      select: { accountId: true, attempts: true, nextTryAt: true, sentAt: true },
    });
    return new Map(
      rows.map((row): [Id<'Account'>, NoticeRecord] => [
        row.accountId as Id<'Account'>,
        {
          attempts: row.attempts,
          nextTryAt: instant(row.nextTryAt),
          sentAt: row.sentAt === null ? null : instant(row.sentAt),
        },
      ]),
    );
  }

  async take(
    market: MarketContext,
    key: PointsChangeNoticeKey,
    attempts: number,
    { now, nextTryAt }: { readonly now: Temporal.Instant; readonly nextTryAt: Temporal.Instant },
  ) {
    const table = this.prisma.tx(market).notificationsPointsChangeNotice;
    const where = whereOf(market, key);
    const { count } =
      attempts === 0
        ? await table.createMany({
            data: [
              {
                ...where,
                tenantId: market.tenantId,
                attempts: 1,
                nextTryAt: date(nextTryAt),
                createdAt: date(now),
              },
            ],
            skipDuplicates: true,
          })
        : await table.updateMany({
            where: { ...where, attempts, sentAt: null },
            data: { attempts: attempts + 1, nextTryAt: date(nextTryAt) },
          });
    return count === 1;
  }

  async markSent(market: MarketContext, key: PointsChangeNoticeKey, at: Temporal.Instant) {
    await this.prisma.tx(market).notificationsPointsChangeNotice.updateMany({
      where: { ...whereOf(market, key), sentAt: null },
      data: { sentAt: date(at) },
    });
  }

  async purgeCreatedBefore(market: MarketContext, cutoff: Temporal.Instant, limit: number) {
    const table = this.prisma.tx(market).notificationsPointsChangeNotice;
    const expired = { marketId: market.marketId, createdAt: { lt: date(cutoff) } };
    const rows = await table.findMany({
      where: expired,
      orderBy: { createdAt: 'asc' },
      take: limit,
      select: { programVersion: true, accountId: true },
    });
    if (rows.length === 0) return 0;
    const { count } = await table.deleteMany({ where: { ...expired, OR: rows } });
    return count;
  }
}
