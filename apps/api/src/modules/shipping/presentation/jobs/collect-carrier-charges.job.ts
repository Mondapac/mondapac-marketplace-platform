import { Temporal } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { CollectCarrierCharges } from '../../application/use-cases/collect-carrier-charges.use-case';

/** The job's name. */
export const COLLECT_CARRIER_CHARGES_JOB = 'shipping.collect-carrier-charges';

/**
 * `shipping.collect-carrier-charges`: every 15 minutes per hosted Market, through
 * `CollectCarrierCharges` (rule `system`). Idempotent and safe to overlap with a late run of itself. A
 * failure throws, so the scheduler logs that Market's run as failed and continues with the next.
 */
export function collectCarrierChargesJob(collect: CollectCarrierCharges): JobDefinition {
  return {
    name: COLLECT_CARRIER_CHARGES_JOB,
    every: Temporal.Duration.from({ minutes: 15 }),
    maxRunMs: 300_000,
    async run(context: JobContext): Promise<void> {
      const result = await collect.execute(context, {});
      if (!result.ok) {
        throw new Error(`${COLLECT_CARRIER_CHARGES_JOB} refused: ${result.error.code}`);
      }
    },
  };
}
