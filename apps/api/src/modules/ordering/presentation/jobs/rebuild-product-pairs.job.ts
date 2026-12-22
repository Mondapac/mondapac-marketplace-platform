import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import {
  MAX_RUN_MS,
  type JobContext,
  type JobDefinition,
} from '../../../../platform/scheduler/job-registry';
import type { RebuildProductPairs } from '../../application/use-cases/rebuild-product-pairs.use-case';

export const REBUILD_PRODUCT_PAIRS_JOB = 'ordering.rebuild-product-pairs';

/**
 * `ordering.rebuild-product-pairs`, every 24 hours (related products phase 1): for each hosted
 * Market, the scheduler's system-actor context goes unchanged to {@link RebuildProductPairs} (rule
 * `system`). A refusal throws, so the scheduler logs that Market's run as failed and continues;
 * the old table stays. Idempotent: a second or overlapping run rebuilds the same table.
 */
export function rebuildProductPairsJob(rebuild: RebuildProductPairs): JobDefinition {
  const logger = new Logger('RebuildProductPairsJob');
  return {
    name: REBUILD_PRODUCT_PAIRS_JOB,
    every: Temporal.Duration.from({ hours: 24 }),
    maxRunMs: MAX_RUN_MS,
    // "Bought together" rows are empty until the first run: run soon after the worker starts.
    runAtStart: true,
    async run(context: JobContext): Promise<void> {
      const result = await rebuild.execute(context, {});
      if (!result.ok) {
        logger.error({
          msg: `${REBUILD_PRODUCT_PAIRS_JOB}.refused`,
          marketId: context.market.marketId,
          correlationId: context.correlationId,
          code: result.error.code,
        });
        throw new Error(`${REBUILD_PRODUCT_PAIRS_JOB} refused: ${result.error.code}`);
      }
      logger.log({
        msg: REBUILD_PRODUCT_PAIRS_JOB,
        marketId: context.market.marketId,
        correlationId: context.correlationId,
        ...result.value,
      });
    },
  };
}
