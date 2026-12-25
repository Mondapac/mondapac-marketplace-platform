import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { SendAutomaticMails } from '../../application/use-cases/send-automatic-mails.use-case';

/** The job's name. */
export const SEND_AUTOMATIC_MAILS_JOB = 'notifications.automatic-mails';

/**
 * `notifications.automatic-mails`, every 15 minutes: for each hosted Market, the scheduler passes the
 * Market's system-actor context unchanged to {@link SendAutomaticMails} (rule `system`). A refusal
 * throws, so the scheduler logs that Market's run as failed and continues. Only counts reach the log.
 */
export function sendAutomaticMailsJob(send: SendAutomaticMails): JobDefinition {
  const logger = new Logger('SendAutomaticMailsJob');
  return {
    name: SEND_AUTOMATIC_MAILS_JOB,
    every: Temporal.Duration.from({ minutes: 15 }),
    maxRunMs: 300_000,
    async run(context: JobContext): Promise<void> {
      const result = await send.execute(context, {});
      if (!result.ok) throw new Error(`${SEND_AUTOMATIC_MAILS_JOB} refused: ${result.error.code}`);
      logger.log({
        msg: SEND_AUTOMATIC_MAILS_JOB,
        marketId: context.market.marketId,
        correlationId: context.correlationId,
        ...result.value,
      });
    },
  };
}
