import type { FactoryProvider } from '@nestjs/common';
import { ok, type Temporal } from '@mondapac/shared-kernel';
import { PrismaService } from '../../../platform/persistence/prisma.service';
import { newlyDeleted, RetentionCounters } from '../../../platform/retention/retention-periods';
import { UNIT_OF_WORK, type UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import { dietReportPurgeEdge } from '../application/use-cases/purge-diet-reports.use-case';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);

/** What a shorter period deletes of the buyers' diet reports (ADR-0076). */
export const dietReportRetentionCounterProvider: FactoryProvider = {
  provide: Symbol('catalog:diet-report-retention-counter'),
  inject: [PrismaService, UNIT_OF_WORK, RetentionCounters],
  useFactory: (
    prisma: PrismaService,
    unitOfWork: UnitOfWork,
    counters: RetentionCounters,
  ): true => {
    counters.register('diet-reports', async ({ market }, change, take) => {
      const { from, to } = newlyDeleted(change, ({ years }, at) => dietReportPurgeEdge(at, years));
      const reportedAt = { lt: toDate(to), ...(from === null ? {} : { gte: toDate(from) }) };
      const where = { marketId: market.marketId, reportedAt };
      const counted = await unitOfWork.run<number, never>(
        market,
        async () => ok(await prisma.tx(market).catalogProductDietReport.count({ where, take })),
        { readOnly: true },
      );
      return counted.ok ? counted.value : null;
    });
    return true;
  },
};
