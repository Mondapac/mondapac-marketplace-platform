import { Temporal } from '@mondapac/shared-kernel';
import type { MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { WorkQueueCount } from '../../../platform/work-queue/work-queue-count';
import type { WalletWorkQueueCountReader } from '../application/ports/work-queue-count.reader';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date | null): Temporal.Instant | null =>
  date === null ? null : Temporal.Instant.fromEpochMilliseconds(date.getTime());

/**
 * {@link WalletWorkQueueCountReader} over Prisma: one aggregate and one count, times only.
 * A request past its expiry that the sweep has not closed yet can no longer be decided, so it is
 * not counted. Reads the pending rows only.
 */
export class PrismaWalletWorkQueueCountReader implements WalletWorkQueueCountReader {
  constructor(private readonly prisma: PrismaService) {}

  async creditRequests(
    market: MarketContext,
    now: Temporal.Instant,
    staleBefore: Temporal.Instant,
  ): Promise<WorkQueueCount> {
    const requests = this.prisma.tx(market).walletAdminCreditRequest;
    const where = {
      marketId: market.marketId,
      status: 'pending',
      expiresAt: { gt: toDate(now) },
    };
    const [all, overdue] = await Promise.all([
      requests.aggregate({ where, _count: { _all: true }, _min: { requestedAt: true } }),
      requests.count({ where: { ...where, requestedAt: { lt: toDate(staleBefore) } } }),
    ]);
    return { count: all._count._all, overdue, oldestAt: toInstant(all._min.requestedAt) };
  }
}
