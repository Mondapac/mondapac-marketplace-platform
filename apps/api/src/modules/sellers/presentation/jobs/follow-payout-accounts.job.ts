import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { FollowPayoutAccounts } from '../../application/use-cases/follow-payout-accounts.use-case';

/** The job's name. */
export const FOLLOW_PAYOUT_ACCOUNTS_JOB = 'sellers.follow-payout-accounts';

/**
 * `sellers.follow-payout-accounts`, every fifteen minutes: the scheduler's system-actor context of each
 * hosted Market goes unchanged to `FollowPayoutAccounts` (rule `system`). Safe to run twice and concurrently.
 * A failed seller throws at the end, so the run is logged as failed; the next one takes it again.
 */
export function followPayoutAccountsJob(follow: FollowPayoutAccounts): JobDefinition {
  const logger = new Logger('SellersFollowPayoutAccountsJob');
  return {
    name: FOLLOW_PAYOUT_ACCOUNTS_JOB,
    every: Temporal.Duration.from({ minutes: 15 }),
    maxRunMs: 120_000,
    async run(context: JobContext): Promise<void> {
      const result = await follow.execute(context);
      if (!result.ok) throw new Error(`${FOLLOW_PAYOUT_ACCOUNTS_JOB} refused`);
      logger.log({
        msg: FOLLOW_PAYOUT_ACCOUNTS_JOB,
        marketId: context.market.marketId,
        correlationId: context.correlationId,
        ...result.value,
      });
      if (result.value.failed > 0) {
        throw new Error(`${FOLLOW_PAYOUT_ACCOUNTS_JOB}: ${result.value.failed} sellers failed`);
      }
    },
  };
}
