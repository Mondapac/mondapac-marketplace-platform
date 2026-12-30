import type { FactoryProvider } from '@nestjs/common';
import { ok, type Temporal } from '@mondapac/shared-kernel';
import { PrismaService } from '../../../platform/persistence/prisma.service';
import { newlyDeleted, RetentionCounters } from '../../../platform/retention/retention-periods';
import { UNIT_OF_WORK, type UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import { monthEndPurgeEdge } from '../domain/month-end-package';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);

/** How many files of month end packages a shorter period deletes (ADR-0076). */
export const monthEndRetentionCounterProvider: FactoryProvider = {
  provide: Symbol('reporting:month-end-retention-counter'),
  inject: [PrismaService, UNIT_OF_WORK, RetentionCounters],
  useFactory: (
    prisma: PrismaService,
    unitOfWork: UnitOfWork,
    counters: RetentionCounters,
  ): true => {
    counters.register('accounting-packages', async ({ market }, change, take) => {
      const { from, to } = newlyDeleted(change, ({ years }, at) => monthEndPurgeEdge(at, years));
      const finishedAt = { lt: toDate(to), ...(from === null ? {} : { gte: toDate(from) }) };
      const where = {
        ...{ marketId: market.marketId, state: 'ready', purgedAt: null },
        finishedAt,
      };
      const counted = await unitOfWork.run<number, never>(
        market,
        async () => ok(await prisma.tx(market).reportingMonthEndPackage.count({ where, take })),
        { readOnly: true },
      );
      return counted.ok ? counted.value : null;
    });
    return true;
  },
};
