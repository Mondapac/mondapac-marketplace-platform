import { Temporal } from '@mondapac/shared-kernel';
import type { MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { WorkQueueCount } from '../../../platform/work-queue/work-queue-count';
import type { CustomersWorkQueueCountReader } from '../application/ports/work-queue-count.reader';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date | null): Temporal.Instant | null =>
  date === null ? null : Temporal.Instant.fromEpochMilliseconds(date.getTime());

/**
 * {@link CustomersWorkQueueCountReader} over Prisma: one aggregate and one count, times only.
 * On the partial index (market_id, scheduled_for) WHERE status = 'pending', which the job reads too.
 * No account id, ticket or reason is selected.
 */
export class PrismaCustomersWorkQueueCountReader implements CustomersWorkQueueCountReader {
  constructor(private readonly prisma: PrismaService) {}

  async deletionRequests(market: MarketContext, now: Temporal.Instant): Promise<WorkQueueCount> {
    const requests = this.prisma.tx(market).customersAccountDeletionRequest;
    const where = { marketId: market.marketId, status: 'pending' };
    const [all, overdue] = await Promise.all([
      requests.aggregate({ where, _count: { _all: true }, _min: { scheduledFor: true } }),
      requests.count({ where: { ...where, scheduledFor: { lt: toDate(now) } } }),
    ]);
    return { count: all._count._all, overdue, oldestAt: toInstant(all._min.scheduledFor) };
  }
}
