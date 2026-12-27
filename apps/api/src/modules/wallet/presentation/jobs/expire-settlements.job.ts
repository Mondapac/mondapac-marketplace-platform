import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { ExpireSettlements } from '../../application/use-cases/expire-settlements.use-case';

export const EXPIRE_SETTLEMENTS_JOB = 'wallet.expire-settlements';

/**
 * `wallet.expire-settlements`, every 5 minutes: for each hosted Market, the scheduler's
 * system-actor context goes unchanged to `ExpireSettlements` (rule `system`), which marks
 * pending settlements of a customer's credit past their expiry as expired, audited. No money moves. Safe to
 * run twice and concurrently: each request is one unit under its row lock.
 */
export function expireSettlementsJob(expire: ExpireSettlements): JobDefinition {
  const logger = new Logger('ExpireSettlementsJob');
  return {
    name: EXPIRE_SETTLEMENTS_JOB,
    every: Temporal.Duration.from({ minutes: 5 }),
    async run(context: JobContext): Promise<void> {
      const result = await expire.execute(context, {});
      if (!result.ok) {
        throw new Error(`${EXPIRE_SETTLEMENTS_JOB} refused: ${result.error.code}`);
      }
      const fields = { marketId: context.market.marketId, correlationId: context.correlationId };
      for (const id of result.value.failed) {
        logger.error({ msg: `${EXPIRE_SETTLEMENTS_JOB}.failed`, ...fields, id });
      }
      if (result.value.expired > 0) {
        logger.log({
          msg: EXPIRE_SETTLEMENTS_JOB,
          ...fields,
          expired: result.value.expired,
        });
      }
    },
  };
}
