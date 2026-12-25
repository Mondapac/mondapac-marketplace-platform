import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { PurgeMarketingMailSlots } from '../../application/use-cases/purge-marketing-mail-slots.use-case';

/** The job's name. */
export const PURGE_MARKETING_MAIL_SLOTS_JOB = 'notifications.purge-marketing-mail-slots';

/**
 * `notifications.purge-marketing-mail-slots`, daily: for each hosted Market, the scheduler passes
 * the Market's system-actor context unchanged to {@link PurgeMarketingMailSlots} (rule `system`). A
 * refusal throws, so the scheduler logs that Market's run as failed and continues.
 */
export function purgeMarketingMailSlotsJob(purge: PurgeMarketingMailSlots): JobDefinition {
  const logger = new Logger('PurgeMarketingMailSlotsJob');
  return {
    name: PURGE_MARKETING_MAIL_SLOTS_JOB,
    every: Temporal.Duration.from({ hours: 24 }),
    async run(context: JobContext): Promise<void> {
      const result = await purge.execute(context, {});
      if (!result.ok) {
        throw new Error(`${PURGE_MARKETING_MAIL_SLOTS_JOB} refused: ${result.error.code}`);
      }
      logger.log({
        msg: PURGE_MARKETING_MAIL_SLOTS_JOB,
        marketId: context.market.marketId,
        correlationId: context.correlationId,
        ...result.value,
      });
    },
  };
}
