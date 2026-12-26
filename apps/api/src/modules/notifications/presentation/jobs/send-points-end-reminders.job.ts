import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { SendPointsEndReminders } from '../../application/use-cases/send-points-end-reminders.use-case';

/** The job's name. */
export const SEND_POINTS_END_REMINDERS_JOB = 'notifications.points-end-reminders';

/**
 * `notifications.points-end-reminders`, every 15 minutes: for each hosted Market, the scheduler passes
 * the Market's system-actor context unchanged to {@link SendPointsEndReminders} (rule `system`). A
 * refusal throws, so the scheduler logs that Market's run as failed and continues. Only counts reach
 * the log.
 */
export function sendPointsEndRemindersJob(send: SendPointsEndReminders): JobDefinition {
  const logger = new Logger('SendPointsEndRemindersJob');
  return {
    name: SEND_POINTS_END_REMINDERS_JOB,
    every: Temporal.Duration.from({ minutes: 15 }),
    maxRunMs: 300_000,
    async run(context: JobContext): Promise<void> {
      const result = await send.execute(context, {});
      if (!result.ok) {
        throw new Error(`${SEND_POINTS_END_REMINDERS_JOB} refused: ${result.error.code}`);
      }
      const { outcomes, purged } = result.value;
      if (purged === 0 && Object.values(outcomes).every((count) => count === 0)) return;
      logger.log({
        msg: SEND_POINTS_END_REMINDERS_JOB,
        marketId: context.market.marketId,
        correlationId: context.correlationId,
        ...outcomes,
        purged,
      });
    },
  };
}
