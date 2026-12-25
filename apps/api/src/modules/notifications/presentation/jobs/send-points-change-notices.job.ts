import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { SendPointsChangeNotices } from '../../application/use-cases/send-points-change-notices.use-case';

/** The job's name. */
export const SEND_POINTS_CHANGE_NOTICES_JOB = 'notifications.points-change-notices';

/**
 * `notifications.points-change-notices`, every 15 minutes: for each hosted Market, the scheduler
 * passes the Market's system-actor context unchanged to {@link SendPointsChangeNotices} (rule
 * `system`). A refusal throws, so the scheduler logs that Market's run as failed and continues. Only
 * counts reach the log.
 */
export function sendPointsChangeNoticesJob(send: SendPointsChangeNotices): JobDefinition {
  const logger = new Logger('SendPointsChangeNoticesJob');
  return {
    name: SEND_POINTS_CHANGE_NOTICES_JOB,
    every: Temporal.Duration.from({ minutes: 15 }),
    maxRunMs: 300_000,
    async run(context: JobContext): Promise<void> {
      const result = await send.execute(context, {});
      if (!result.ok) {
        throw new Error(`${SEND_POINTS_CHANGE_NOTICES_JOB} refused: ${result.error.code}`);
      }
      const { outcomes, purged, version } = result.value;
      if (version === null && purged === 0) return;
      logger.log({
        msg: SEND_POINTS_CHANGE_NOTICES_JOB,
        marketId: context.market.marketId,
        correlationId: context.correlationId,
        version,
        ...outcomes,
        purged,
      });
    },
  };
}
