import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { DecideDueReferrals } from '../../application/use-cases/decide-due-referrals.use-case';

/** The job's name. */
export const DECIDE_DUE_REFERRALS_JOB = 'promotions.decide-due-referrals';

/**
 * `promotions.decide-due-referrals`: every 15 minutes per hosted Market, through `DecideDueReferrals`
 * (rule `system`), the worker decides the friend referrals whose order can no longer be returned.
 * Safe to overlap with a late run of itself: a referral leaves WAITING once, in the unit that
 * reserves its rewards. A refusal throws, so the scheduler logs that Market's run as failed and
 * continues with the next.
 */
export function decideDueReferralsJob(decideDue: DecideDueReferrals): JobDefinition {
  const logger = new Logger('DecideDueReferralsJob');
  return {
    name: DECIDE_DUE_REFERRALS_JOB,
    every: Temporal.Duration.from({ minutes: 15 }),
    maxRunMs: 600_000,
    async run(context: JobContext): Promise<void> {
      const result = await decideDue.execute(context, undefined);
      if (!result.ok) throw new Error(`${DECIDE_DUE_REFERRALS_JOB} refused: ${result.error.code}`);
      logger.log({
        msg: DECIDE_DUE_REFERRALS_JOB,
        marketId: context.market.marketId,
        correlationId: context.correlationId,
        ...result.value,
      });
    },
  };
}
