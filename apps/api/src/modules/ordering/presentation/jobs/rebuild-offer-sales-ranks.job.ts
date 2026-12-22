import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import {
  MAX_RUN_MS,
  type JobContext,
  type JobDefinition,
} from '../../../../platform/scheduler/job-registry';
import type { RebuildOfferSalesRanks } from '../../application/use-cases/rebuild-offer-sales-ranks.use-case';

export const REBUILD_OFFER_SALES_RANKS_JOB = 'ordering.rebuild-offer-sales-ranks';

/**
 * `ordering.rebuild-offer-sales-ranks`, every 15 minutes (showcases phase 1): for each hosted
 * Market, the scheduler's system-actor context goes unchanged to {@link RebuildOfferSalesRanks}
 * (rule `system`). A refusal throws, so the scheduler logs that Market's run as failed and
 * continues; the old ranking stays. Idempotent: a second or overlapping run rebuilds the same table.
 */
export function rebuildOfferSalesRanksJob(rebuild: RebuildOfferSalesRanks): JobDefinition {
  const logger = new Logger('RebuildOfferSalesRanksJob');
  return {
    name: REBUILD_OFFER_SALES_RANKS_JOB,
    every: Temporal.Duration.from({ minutes: 15 }),
    maxRunMs: MAX_RUN_MS,
    // Ranked showcases are empty until the first run: run soon after the worker starts.
    runAtStart: true,
    async run(context: JobContext): Promise<void> {
      const result = await rebuild.execute(context, {});
      if (!result.ok) {
        logger.error({
          msg: `${REBUILD_OFFER_SALES_RANKS_JOB}.refused`,
          marketId: context.market.marketId,
          correlationId: context.correlationId,
          code: result.error.code,
        });
        throw new Error(`${REBUILD_OFFER_SALES_RANKS_JOB} refused: ${result.error.code}`);
      }
      logger.log({
        msg: REBUILD_OFFER_SALES_RANKS_JOB,
        marketId: context.market.marketId,
        correlationId: context.correlationId,
        ...result.value,
      });
    },
  };
}
