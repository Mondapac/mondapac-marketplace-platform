import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { SendTermsNotices } from '../../application/use-cases/send-terms-notices.use-case';

/** The job's name. */
export const SEND_TERMS_NOTICES_JOB = 'notifications.terms-notices';

/**
 * `notifications.terms-notices`, every 15 minutes: for each hosted Market, the scheduler passes the
 * Market's system-actor context unchanged to {@link SendTermsNotices} (rule `system`). A refusal
 * throws, so the scheduler logs that Market's run as failed and continues. Only counts reach the log.
 */
export function sendTermsNoticesJob(send: SendTermsNotices): JobDefinition {
  const logger = new Logger('SendTermsNoticesJob');
  return {
    name: SEND_TERMS_NOTICES_JOB,
    every: Temporal.Duration.from({ minutes: 15 }),
    maxRunMs: 300_000,
    async run(context: JobContext): Promise<void> {
      const result = await send.execute(context, {});
      if (!result.ok) throw new Error(`${SEND_TERMS_NOTICES_JOB} refused: ${result.error.code}`);
      const { outcomes, versionNo } = result.value;
      if (Object.values(outcomes).every((count) => count === 0)) return;
      logger.log({
        msg: SEND_TERMS_NOTICES_JOB,
        marketId: context.market.marketId,
        correlationId: context.correlationId,
        versionNo,
        ...outcomes,
      });
    },
  };
}
