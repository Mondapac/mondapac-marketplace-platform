import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { AskSellerTerms } from '../../application/use-cases/ask-seller-terms.use-case';

/** The job's name. */
export const ASK_SELLER_TERMS_JOB = 'sellers.ask-seller-terms';

/**
 * `sellers.ask-seller-terms`, every fifteen minutes: the scheduler's system-actor context of each
 * hosted Market goes unchanged to `AskSellerTerms` (rule `system`). Safe to run twice and concurrently.
 * A failed seller throws at the end, so the run is logged as failed; the next one takes it again.
 */
export function askSellerTermsJob(ask: AskSellerTerms): JobDefinition {
  const logger = new Logger('SellersAskSellerTermsJob');
  return {
    name: ASK_SELLER_TERMS_JOB,
    every: Temporal.Duration.from({ minutes: 15 }),
    maxRunMs: 120_000,
    async run(context: JobContext): Promise<void> {
      const result = await ask.execute(context);
      if (!result.ok) throw new Error(`${ASK_SELLER_TERMS_JOB} refused`);
      logger.log({
        msg: ASK_SELLER_TERMS_JOB,
        marketId: context.market.marketId,
        correlationId: context.correlationId,
        ...result.value,
      });
      if (result.value.failed > 0) {
        throw new Error(`${ASK_SELLER_TERMS_JOB}: ${result.value.failed} sellers failed`);
      }
    },
  };
}
