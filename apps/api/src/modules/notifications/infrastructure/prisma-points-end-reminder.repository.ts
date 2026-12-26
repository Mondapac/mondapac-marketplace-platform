import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  PointsEndReminderKey,
  PointsEndReminderRepository,
} from '../application/ports/points-end-reminder.repository';
import type { ReminderDays } from '../domain/points-end-reminder';

const date = (at: Temporal.Instant) => new Date(at.epochMilliseconds);
const instant = (at: Date) => Temporal.Instant.fromEpochMilliseconds(at.getTime());
const whereOf = (market: MarketContext, key: PointsEndReminderKey) => ({
  marketId: market.marketId,
  accountId: key.accountId,
  endsAt: date(key.endsAt),
  days: key.days,
});

/** {@link PointsEndReminderRepository} on `notifications.points_end_reminders`, by `marketId`. */
export class PrismaPointsEndReminderRepository implements PointsEndReminderRepository {
  constructor(private readonly prisma: PrismaService) {}

  async recordsOf(market: MarketContext, accountIds: readonly Id<'Account'>[]) {
    if (accountIds.length === 0) return [];
    const rows = await this.prisma.tx(market).notificationsPointsEndReminder.findMany({
      where: { marketId: market.marketId, accountId: { in: [...accountIds] } },
    });
    return rows.map((row) => ({
      accountId: row.accountId as Id<'Account'>,
      endsAt: instant(row.endsAt),
      days: row.days as ReminderDays,
      attempts: row.attempts,
      nextTryAt: instant(row.nextTryAt),
      sentAt: row.sentAt === null ? null : instant(row.sentAt),
    }));
  }

  async take(
    market: MarketContext,
    key: PointsEndReminderKey,
    attempts: number,
    { now, nextTryAt }: { readonly now: Temporal.Instant; readonly nextTryAt: Temporal.Instant },
  ) {
    const table = this.prisma.tx(market).notificationsPointsEndReminder;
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

  async markSent(market: MarketContext, key: PointsEndReminderKey, at: Temporal.Instant) {
    await this.prisma.tx(market).notificationsPointsEndReminder.updateMany({
      where: { ...whereOf(market, key), sentAt: null },
      data: { sentAt: date(at) },
    });
  }

  async purgeEndedBefore(market: MarketContext, cutoff: Temporal.Instant, limit: number) {
    const table = this.prisma.tx(market).notificationsPointsEndReminder;
    const over = { marketId: market.marketId, endsAt: { lt: date(cutoff) } };
    const rows = await table.findMany({
      where: over,
      orderBy: { endsAt: 'asc' },
      take: limit,
      select: { accountId: true, endsAt: true, days: true },
    });
    if (rows.length === 0) return 0;
    const { count } = await table.deleteMany({ where: { ...over, OR: rows } });
    return count;
  }
}
