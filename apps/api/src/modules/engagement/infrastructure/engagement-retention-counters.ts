import type { FactoryProvider } from '@nestjs/common';
import { ok, type Temporal } from '@mondapac/shared-kernel';
import { PrismaService } from '../../../platform/persistence/prisma.service';
import { newlyDeleted, RetentionCounters } from '../../../platform/retention/retention-periods';
import { UNIT_OF_WORK, type UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import { retentionEdges } from '../domain/behaviour-event';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);

/** What a shorter period deletes of the buyers' and the guests' behaviour (ADR-0076). */
export const engagementRetentionCountersProvider: FactoryProvider = {
  provide: Symbol('engagement:retention-counters'),
  inject: [PrismaService, UNIT_OF_WORK, RetentionCounters],
  useFactory: (
    prisma: PrismaService,
    unitOfWork: UnitOfWork,
    counters: RetentionCounters,
  ): true => {
    counters.register('behaviour', async ({ market }, change, take) => {
      const between = (of: 'account' | 'guest') => {
        const { from, to } = newlyDeleted(change, (kept, at) => retentionEdges(kept, at)[of]);
        return { lt: toDate(to), ...(from === null ? {} : { gte: toDate(from) }) };
      };
      const { marketId } = market;
      const counted = await unitOfWork.run<number, never>(
        market,
        async () => {
          const { engagementBehaviourEvent: events } = prisma.tx(market);
          const accounts = await events.count({
            where: { marketId, accountId: { not: null }, occurredAt: between('account') },
            take,
          });
          const guests = await events.count({
            where: { marketId, guestHash: { not: null }, occurredAt: between('guest') },
            take,
          });
          return ok(accounts + guests);
        },
        { readOnly: true },
      );
      return counted.ok ? counted.value : null;
    });
    return true;
  },
};
