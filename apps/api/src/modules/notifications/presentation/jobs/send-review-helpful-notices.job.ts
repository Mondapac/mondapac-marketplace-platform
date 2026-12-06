import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { SendReviewHelpfulNotices } from '../../application/use-cases/send-review-helpful-notices.use-case';

/** The job's name. */
export const SEND_REVIEW_HELPFUL_NOTICES_JOB = 'notifications.review-helpful-notices';

/**
 * `notifications.review-helpful-notices`, once a day (each review is told at most once a week):
 * for each hosted Market, the scheduler passes the Market's system-actor context unchanged to
 * {@link SendReviewHelpfulNotices} (rule `system`). A refusal throws, so the scheduler logs that
 * Market's run as failed and continues. Only counts reach the log.
 */
export function sendReviewHelpfulNoticesJob(send: SendReviewHelpfulNotices): JobDefinition {
  const logger = new Logger('SendReviewHelpfulNoticesJob');
  return {
    name: SEND_REVIEW_HELPFUL_NOTICES_JOB,
    every: Temporal.Duration.from({ hours: 24 }),
    maxRunMs: 300_000,
    async run(context: JobContext): Promise<void> {
      const result = await send.execute(context, {});
      if (!result.ok) {
        throw new Error(`${SEND_REVIEW_HELPFUL_NOTICES_JOB} refused: ${result.error.code}`);
      }
      logger.log({
        msg: SEND_REVIEW_HELPFUL_NOTICES_JOB,
        marketId: context.market.marketId,
        correlationId: context.correlationId,
        ...result.value,
      });
    },
  };
}
