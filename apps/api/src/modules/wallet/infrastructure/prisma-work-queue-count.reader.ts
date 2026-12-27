import { Temporal } from '@mondapac/shared-kernel';
import type { MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { WorkQueueCount } from '../../../platform/work-queue/work-queue-count';
import type { WalletWorkQueueCountReader } from '../application/ports/work-queue-count.reader';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date | null): Temporal.Instant | null =>
  date === null ? null : Temporal.Instant.fromEpochMilliseconds(date.getTime());

/**
 * {@link WalletWorkQueueCountReader} over Prisma: an aggregate and a count of the credit requests and of the
 * settlements that wait for a second admin, times only.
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
    const tx = this.prisma.tx(market);
    const requests = tx.walletAdminCreditRequest;
    const settlements = tx.walletCreditSettlementRequest;
    const where = {
      marketId: market.marketId,
      status: 'pending',
      expiresAt: { gt: toDate(now) },
    };
    const late = { ...where, requestedAt: { lt: toDate(staleBefore) } };
    const [all, overdue, settling, settlingLate] = await Promise.all([
      requests.aggregate({ where, _count: { _all: true }, _min: { requestedAt: true } }),
      requests.count({ where: late }),
      settlements.aggregate({ where, _count: { _all: true }, _min: { requestedAt: true } }),
      settlements.count({ where: late }),
    ]);
    const oldest = [all._min.requestedAt, settling._min.requestedAt]
      .filter((date) => date !== null)
      .sort((a, b) => a.getTime() - b.getTime())[0];
    return {
      count: all._count._all + settling._count._all,
      overdue: overdue + settlingLate,
      oldestAt: toInstant(oldest ?? null),
    };
  }
}
