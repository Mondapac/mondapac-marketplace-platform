import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { MoveAccountSources } from '../../application/use-cases/move-account-sources.use-case';

/** The job's name. */
export const MOVE_ACCOUNT_SOURCES_JOB = 'marketing.move-account-sources';

/**
 * `marketing.move-account-sources`: every 6 hours per hosted Market, through `MoveAccountSources`
 * (rule `system`). It copies who brought each buyer from `customers` and `promotions`, also the
 * rows an API node of the version before wrote during a deployment. Safe to overlap with itself.
 */
export function moveAccountSourcesJob(move: MoveAccountSources): JobDefinition {
  const logger = new Logger('MoveAccountSourcesJob');
  return {
    name: MOVE_ACCOUNT_SOURCES_JOB,
    every: Temporal.Duration.from({ hours: 6 }),
    maxRunMs: 600_000,
    async run(context: JobContext): Promise<void> {
      const result = await move.execute(context, undefined);
      if (!result.ok) throw new Error(`${MOVE_ACCOUNT_SOURCES_JOB} refused: ${result.error.code}`);
      logger.log({
        msg: MOVE_ACCOUNT_SOURCES_JOB,
        marketId: context.market.marketId,
        correlationId: context.correlationId,
        ...result.value,
      });
    },
  };
}
