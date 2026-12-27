import { Temporal } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { RecordMarketCommissionStarts } from '../../application/use-cases/record-market-commission-starts.use-case';

export const MARKET_COMMISSION_STARTS_JOB = 'commission-payouts.market-commission-starts';

/**
 * `commission-payouts.market-commission-starts`, every 5 minutes: for each hosted Market, writes the audit
 * row of a commission change that came into force and tells the admins. The value itself holds from its
 * start, whether this ran or not (ADR-0077 1.2).
 */
export function marketCommissionStartsJob(record: RecordMarketCommissionStarts): JobDefinition {
  return {
    name: MARKET_COMMISSION_STARTS_JOB,
    every: Temporal.Duration.from({ minutes: 5 }),
    async run(context: JobContext): Promise<void> {
      const result = await record.execute(context, {});
      if (!result.ok) {
        throw new Error(`${MARKET_COMMISSION_STARTS_JOB} refused: ${result.error.code}`);
      }
    },
  };
}
