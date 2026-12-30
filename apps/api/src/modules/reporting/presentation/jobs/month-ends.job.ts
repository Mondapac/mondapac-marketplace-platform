import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { BuildMonthEnds } from '../../application/use-cases/build-month-ends.use-case';
import type { PurgeMonthEnds } from '../../application/use-cases/purge-month-ends.use-case';

export const BUILD_MONTH_ENDS_JOB = 'reporting.build-month-ends';
export const PURGE_MONTH_ENDS_JOB = 'reporting.purge-month-ends';

/**
 * `reporting.build-month-ends`, every minute (worker role): an admin who asks for a package has it in a
 * minute or two, and with nothing to do a tick is a few small reads. Idempotent: a request has one worker.
 */
export function buildMonthEndsJob(build: BuildMonthEnds): JobDefinition {
  const logger = new Logger('BuildMonthEndsJob');
  return {
    name: BUILD_MONTH_ENDS_JOB,
    every: Temporal.Duration.from({ minutes: 1 }),
    maxRunMs: 600_000,
    async run(context: JobContext): Promise<void> {
      const result = await build.execute(context, {});
      if (!result.ok) throw new Error(`${BUILD_MONTH_ENDS_JOB} refused`);
      const { asked, ready, unchanged, failed } = result.value;
      if (asked + ready + unchanged + failed === 0) return;
      logger.log({
        msg: BUILD_MONTH_ENDS_JOB,
        marketId: context.market.marketId,
        correlationId: context.correlationId,
        ...result.value,
      });
    },
  };
}

/** `reporting.purge-month-ends`, every six hours: files whose time is over, and files nobody names. */
export function purgeMonthEndsJob(purge: PurgeMonthEnds): JobDefinition {
  const logger = new Logger('PurgeMonthEndsJob');
  return {
    name: PURGE_MONTH_ENDS_JOB,
    every: Temporal.Duration.from({ hours: 6 }),
    async run(context: JobContext): Promise<void> {
      const result = await purge.execute(context, {});
      if (!result.ok) throw new Error(`${PURGE_MONTH_ENDS_JOB} refused`);
      logger.log({
        msg: PURGE_MONTH_ENDS_JOB,
        marketId: context.market.marketId,
        correlationId: context.correlationId,
        ...result.value,
      });
    },
  };
}
