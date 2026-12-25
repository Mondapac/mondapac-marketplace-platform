import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { SendReviewRequests } from '../../application/use-cases/send-review-requests.use-case';

/** The job's name. */
export const SEND_REVIEW_REQUESTS_JOB = 'notifications.review-requests';

/**
 * `notifications.review-requests`, every hour (each stage's window is three days wide): for each
 * hosted Market, the scheduler passes the Market's system-actor context unchanged to
 * {@link SendReviewRequests} (rule `system`). A refusal throws, so the scheduler logs that
 * Market's run as failed and continues. Only counts reach the log.
 */
export function sendReviewRequestsJob(send: SendReviewRequests): JobDefinition {
  const logger = new Logger('SendReviewRequestsJob');
  return {
    name: SEND_REVIEW_REQUESTS_JOB,
    every: Temporal.Duration.from({ hours: 1 }),
    maxRunMs: 300_000,
    async run(context: JobContext): Promise<void> {
      const result = await send.execute(context, {});
      if (!result.ok) throw new Error(`${SEND_REVIEW_REQUESTS_JOB} refused: ${result.error.code}`);
      logger.log({
        msg: SEND_REVIEW_REQUESTS_JOB,
        marketId: context.market.marketId,
        correlationId: context.correlationId,
        mode: result.value.mode,
        held: result.value.held,
        ...result.value.outcomes,
        purged: result.value.purged,
      });
    },
  };
}
