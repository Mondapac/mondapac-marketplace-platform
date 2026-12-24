import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { PurgeBrandMergeMoves } from '../../application/use-cases/purge-brand-merge-moves.use-case';
import type { SendBrandMergeNotices } from '../../application/use-cases/send-brand-merge-notices.use-case';

export const SEND_BRAND_MERGE_NOTICES_JOB = 'catalog.send-brand-merge-notices';
export const PURGE_BRAND_MERGE_MOVES_JOB = 'catalog.purge-brand-merge-moves';

/**
 * `catalog.send-brand-merge-notices`: every minute per hosted Market, through
 * `SendBrandMergeNotices` (rule `system`): the held "joined with a listed brand" notices of
 * proposal merges whose 15 minutes have passed (brands upgrade PR 2.1). A refusal throws, so the
 * scheduler logs that Market's run as failed and continues.
 */
export function sendBrandMergeNoticesJob(send: SendBrandMergeNotices): JobDefinition {
  const logger = new Logger('SendBrandMergeNoticesJob');
  return {
    name: SEND_BRAND_MERGE_NOTICES_JOB,
    every: Temporal.Duration.from({ minutes: 1 }),
    async run(context: JobContext): Promise<void> {
      const result = await send.execute(context, {});
      if (!result.ok)
        throw new Error(`${SEND_BRAND_MERGE_NOTICES_JOB} refused: ${result.error.code}`);
      if (result.value.sent + result.value.skipped === 0) return;
      logger.log({
        msg: SEND_BRAND_MERGE_NOTICES_JOB,
        marketId: context.market.marketId,
        correlationId: context.correlationId,
        ...result.value,
      });
    },
  };
}

/**
 * `catalog.purge-brand-merge-moves`: every 6 hours per hosted Market, through
 * `PurgeBrandMergeMoves` (rule `system`): the moved-product lists of merges whose Undo ended.
 */
export function purgeBrandMergeMovesJob(purge: PurgeBrandMergeMoves): JobDefinition {
  const logger = new Logger('PurgeBrandMergeMovesJob');
  return {
    name: PURGE_BRAND_MERGE_MOVES_JOB,
    every: Temporal.Duration.from({ hours: 6 }),
    async run(context: JobContext): Promise<void> {
      const result = await purge.execute(context, {});
      if (!result.ok)
        throw new Error(`${PURGE_BRAND_MERGE_MOVES_JOB} refused: ${result.error.code}`);
      logger.log({
        msg: PURGE_BRAND_MERGE_MOVES_JOB,
        marketId: context.market.marketId,
        correlationId: context.correlationId,
        ...result.value,
      });
    },
  };
}
