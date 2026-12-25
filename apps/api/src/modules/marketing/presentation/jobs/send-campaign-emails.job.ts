import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { SendCampaignEmails } from '../../application/use-cases/send-campaign-emails.use-case';

/** The job's name. */
export const SEND_CAMPAIGN_EMAILS_JOB = 'marketing.send-campaign-emails';

/**
 * `marketing.send-campaign-emails`: every minute per hosted Market, through `SendCampaignEmails`
 * (rule `system`). Its time is shared by all Markets and shorter than its lock, so two runs do not
 * meet; if they do, a customer's row is written before the mail, so nobody gets it twice. An email
 * whose step failed fails the run after the others were done, so it is seen.
 */
export function sendCampaignEmailsJob(send: SendCampaignEmails): JobDefinition {
  const logger = new Logger('SendCampaignEmailsJob');
  return {
    name: SEND_CAMPAIGN_EMAILS_JOB,
    every: Temporal.Duration.from({ minutes: 1 }),
    maxRunMs: 120_000,
    async run(context: JobContext): Promise<void> {
      const result = await send.execute(context, {});
      if (!result.ok) throw new Error(`${SEND_CAMPAIGN_EMAILS_JOB} refused: ${result.error.code}`);
      const { due, sent, failed } = result.value;
      if (due > 0) {
        logger.log({
          msg: SEND_CAMPAIGN_EMAILS_JOB,
          marketId: context.market.marketId,
          correlationId: context.correlationId,
          due,
          sent,
          failed: failed.length,
        });
      }
      if (failed.length > 0) {
        throw new Error(`${SEND_CAMPAIGN_EMAILS_JOB}: ${failed.length} failed`);
      }
    },
  };
}
