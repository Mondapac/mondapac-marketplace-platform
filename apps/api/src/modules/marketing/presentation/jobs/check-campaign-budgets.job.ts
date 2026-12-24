import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { CheckCampaignBudgets } from '../../application/use-cases/check-campaign-budgets.use-case';

/** The job's name. */
export const CHECK_CAMPAIGN_BUDGETS_JOB = 'marketing.check-campaign-budgets';

/**
 * `marketing.check-campaign-budgets`: every 5 minutes per hosted Market, through
 * `CheckCampaignBudgets` (rule `system`). Safe to overlap with a late run of itself: a reading is
 * written only over the campaign it was decided on, and stopping a paused promotion does nothing.
 * A campaign that could not be checked fails the run after the others were, so it is seen.
 */
export function checkCampaignBudgetsJob(check: CheckCampaignBudgets): JobDefinition {
  const logger = new Logger('CheckCampaignBudgetsJob');
  return {
    name: CHECK_CAMPAIGN_BUDGETS_JOB,
    every: Temporal.Duration.from({ minutes: 5 }),
    maxRunMs: 240_000,
    async run(context: JobContext): Promise<void> {
      const result = await check.execute(context, undefined);
      if (!result.ok)
        throw new Error(`${CHECK_CAMPAIGN_BUDGETS_JOB} refused: ${result.error.code}`);
      logger.log({
        msg: CHECK_CAMPAIGN_BUDGETS_JOB,
        marketId: context.market.marketId,
        correlationId: context.correlationId,
        ...result.value,
      });
      if (result.value.failed.length > 0) {
        throw new Error(`${CHECK_CAMPAIGN_BUDGETS_JOB}: ${result.value.failed.length} not checked`);
      }
    },
  };
}
