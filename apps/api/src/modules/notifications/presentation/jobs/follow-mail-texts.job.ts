import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { FollowMailText } from '../../application/use-cases/follow-mail-text.use-case';

/** The job's name. */
export const FOLLOW_MAIL_TEXTS_JOB = 'notifications.follow-mail-texts';

/**
 * `notifications.follow-mail-texts`, when a worker starts and then hourly: hands every published email text to
 * its translations again (email texts plan PR 1.3). It catches up on texts from before the subscriber,
 * and on those that a release put in or out of force. Run twice, it changes nothing. A mail that was
 * refused fails the run, so that the scheduler tries again; the others are done. The first run of a release is
 * often refused with `catalogue-behind`, because the key sync starts at the same time.
 */
export function followMailTextsJob(follow: FollowMailText): JobDefinition {
  const logger = new Logger('FollowMailTextsJob');
  return {
    name: FOLLOW_MAIL_TEXTS_JOB,
    every: Temporal.Duration.from({ hours: 1 }),
    runAtStart: true,
    async run(context: JobContext): Promise<void> {
      const result = await follow.execute(context, { textId: null });
      if (!result.ok) throw new Error(`${FOLLOW_MAIL_TEXTS_JOB} refused: ${result.error.code}`);
      logger.log({
        msg: FOLLOW_MAIL_TEXTS_JOB,
        marketId: context.market.marketId,
        correlationId: context.correlationId,
        ...result.value,
      });
      const { refused } = result.value;
      if (refused.length > 0) {
        const reasons = [...new Set(refused)].join(', ');
        throw new Error(
          `${FOLLOW_MAIL_TEXTS_JOB}: ${refused.length} texts were refused (${reasons})`,
        );
      }
    },
  };
}
