import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { SendCommissionChangeNotices } from '../../application/use-cases/send-commission-change-notices.use-case';

/** The job's name. */
export const SEND_COMMISSION_CHANGE_NOTICES_JOB = 'notifications.commission-change-notices';

/**
 * `notifications.commission-change-notices`, every 15 minutes: for each hosted Market, the scheduler
 * passes the Market's system-actor context unchanged to {@link SendCommissionChangeNotices} (rule
 * `system`). A refusal throws, so the scheduler logs that Market's run as failed and continues. Only
 * counts reach the log.
 */
export function sendCommissionChangeNoticesJob(send: SendCommissionChangeNotices): JobDefinition {
  const logger = new Logger('SendCommissionChangeNoticesJob');
  return {
    name: SEND_COMMISSION_CHANGE_NOTICES_JOB,
    every: Temporal.Duration.from({ minutes: 15 }),
    maxRunMs: 300_000,
    async run(context: JobContext): Promise<void> {
      const result = await send.execute(context, {});
      if (!result.ok) {
        throw new Error(`${SEND_COMMISSION_CHANGE_NOTICES_JOB} refused: ${result.error.code}`);
      }
      const { announcements, outcomes, purged } = result.value;
      const told = Object.values(outcomes).some((count) => count > 0);
      if (!told && purged === 0) return;
      logger.log({
        msg: SEND_COMMISSION_CHANGE_NOTICES_JOB,
        marketId: context.market.marketId,
        correlationId: context.correlationId,
        announcements,
        ...outcomes,
        purged,
      });
    },
  };
}
