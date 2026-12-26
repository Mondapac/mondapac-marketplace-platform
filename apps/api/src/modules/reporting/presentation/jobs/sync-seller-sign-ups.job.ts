import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { SyncSellerSignUps } from '../../application/use-cases/sync-seller-sign-ups.use-case';

/** The job's name. */
export const SYNC_SELLER_SIGN_UPS_JOB = 'reporting.sync-seller-sign-ups';

/**
 * `reporting.sync-seller-sign-ups`, hourly (worker role): how far the seller sign-ups got, for the
 * funnel of Analytics > Sellers. The Market's system-actor context goes unchanged to the use case
 * (rule `system`). Safe to repeat and to overlap. A part that failed throws once the rest is done, so
 * the scheduler logs the run as failed. Logs counts only.
 */
export function syncSellerSignUpsJob(sync: SyncSellerSignUps): JobDefinition {
  const logger = new Logger('SyncSellerSignUpsJob');
  return {
    name: SYNC_SELLER_SIGN_UPS_JOB,
    every: Temporal.Duration.from({ hours: 1 }),
    maxRunMs: 600_000,
    async run(context: JobContext): Promise<void> {
      const result = await sync.execute(context, {});
      if (!result.ok) throw new Error(`${SYNC_SELLER_SIGN_UPS_JOB} refused: ${result.error.code}`);
      logger.log({
        msg: SYNC_SELLER_SIGN_UPS_JOB,
        marketId: context.market.marketId,
        correlationId: context.correlationId,
        ...result.value,
      });
      if (result.value.failed > 0) {
        throw new Error(`${SYNC_SELLER_SIGN_UPS_JOB}: ${result.value.failed} part(s) failed`);
      }
    },
  };
}
