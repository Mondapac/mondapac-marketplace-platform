import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { SyncCourierInvoices } from '../../application/use-cases/sync-courier-invoices.use-case';

export const SYNC_COURIER_INVOICES_JOB = 'reporting.sync-courier-invoices';

/**
 * `reporting.sync-courier-invoices`, every minute and at worker start (worker role): reads again the
 * deliveries of courier invoices that were confirmed, voided or settled (delivery cost report, PR
 * 3.3), at most 20 pages for at most a minute; with nothing asked for, a tick is one read. The
 * Market's system-actor context goes unchanged to the use case (rule `system`). Resumable and
 * idempotent. A failed read or write, or a refused delivery, throws, so the scheduler logs that
 * Market's run as failed. Logs counts only.
 */
export function syncCourierInvoicesJob(sync: SyncCourierInvoices): JobDefinition {
  const logger = new Logger('SyncCourierInvoicesJob');
  return {
    name: SYNC_COURIER_INVOICES_JOB,
    every: Temporal.Duration.from({ minutes: 1 }),
    maxRunMs: 180_000,
    runAtStart: true,
    async run(context: JobContext): Promise<void> {
      const result = await sync.execute(context, {});
      if (!result.ok) {
        throw new Error(`${SYNC_COURIER_INVOICES_JOB} refused: ${result.error.code}`);
      }
      if (result.value.pages === 0) return;
      logger.log({
        msg: SYNC_COURIER_INVOICES_JOB,
        marketId: context.market.marketId,
        correlationId: context.correlationId,
        ...result.value,
      });
      if (result.value.failedFacts > 0) {
        throw new Error(
          `${SYNC_COURIER_INVOICES_JOB}: ${result.value.failedFacts} fact(s) not written`,
        );
      }
    },
  };
}
