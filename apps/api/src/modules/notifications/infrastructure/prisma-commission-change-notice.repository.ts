import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  CommissionChangeNoticeKey,
  CommissionChangeNoticeRepository,
  CommissionMomentKey,
} from '../application/ports/commission-change-notice.repository';
import type { NoticeRecord } from '../domain/points-change-notice';

const date = (at: Temporal.Instant) => new Date(at.epochMilliseconds);
const instant = (at: Date) => Temporal.Instant.fromEpochMilliseconds(at.getTime());
const whereOf = (market: MarketContext, key: CommissionChangeNoticeKey) => ({
  marketId: market.marketId,
  versionId: key.versionId,
  moment: key.moment,
  sellerId: key.sellerId,
});

/** {@link CommissionChangeNoticeRepository} on `notifications.commission_change_notices`, by `marketId`. */
export class PrismaCommissionChangeNoticeRepository implements CommissionChangeNoticeRepository {
  constructor(private readonly prisma: PrismaService) {}

  async recordsOf(
    market: MarketContext,
    { versionId, moment }: CommissionMomentKey,
    sellerIds: readonly Id<'Seller'>[],
  ) {
    const rows = await this.prisma.tx(market).notificationsCommissionChangeNotice.findMany({
      where: {
        marketId: market.marketId,
        versionId,
        moment,
        sellerId: { in: [...sellerIds] },
      },
      select: { sellerId: true, attempts: true, nextTryAt: true, sentAt: true },
    });
    return new Map(
      rows.map((row): [Id<'Seller'>, NoticeRecord] => [
        row.sellerId as Id<'Seller'>,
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
    key: CommissionChangeNoticeKey,
    attempts: number,
    { now, nextTryAt }: { readonly now: Temporal.Instant; readonly nextTryAt: Temporal.Instant },
  ) {
    const table = this.prisma.tx(market).notificationsCommissionChangeNotice;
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

  async markSent(market: MarketContext, key: CommissionChangeNoticeKey, at: Temporal.Instant) {
    await this.prisma.tx(market).notificationsCommissionChangeNotice.updateMany({
      where: { ...whereOf(market, key), sentAt: null },
      data: { sentAt: date(at) },
    });
  }

  async purgeCreatedBefore(market: MarketContext, cutoff: Temporal.Instant, limit: number) {
    const table = this.prisma.tx(market).notificationsCommissionChangeNotice;
    const expired = { marketId: market.marketId, createdAt: { lt: date(cutoff) } };
    const rows = await table.findMany({
      where: expired,
      orderBy: { createdAt: 'asc' },
      take: limit,
      select: { versionId: true, moment: true, sellerId: true },
    });
    if (rows.length === 0) return 0;
    const { count } = await table.deleteMany({ where: { ...expired, OR: rows } });
    return count;
  }
}
