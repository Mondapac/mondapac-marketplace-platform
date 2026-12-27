import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { PurgeMailBlocks } from '../../application/use-cases/purge-mail-blocks.use-case';

/** The job's name. */
export const PURGE_MAIL_BLOCKS_JOB = 'notifications.purge-mail-blocks';

/**
 * `notifications.purge-mail-blocks`, daily: for each hosted Market, the scheduler passes
 * the Market's system-actor context unchanged to {@link PurgeMailBlocks} (rule `system`). A
 * refusal throws, so the scheduler logs that Market's run as failed and continues.
 */
export function purgeMailBlocksJob(purge: PurgeMailBlocks): JobDefinition {
  const logger = new Logger('PurgeMailBlocksJob');
  return {
    name: PURGE_MAIL_BLOCKS_JOB,
    every: Temporal.Duration.from({ hours: 24 }),
    async run(context: JobContext): Promise<void> {
      const result = await purge.execute(context, {});
      if (!result.ok) {
        throw new Error(`${PURGE_MAIL_BLOCKS_JOB} refused: ${result.error.code}`);
      }
      logger.log({
        msg: PURGE_MAIL_BLOCKS_JOB,
        marketId: context.market.marketId,
        correlationId: context.correlationId,
        ...result.value,
      });
    },
  };
}
