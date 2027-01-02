import { Temporal } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { CollectCarrierCharges } from '../../application/use-cases/collect-carrier-charges.use-case';

/** The jobs' names. */
export const COLLECT_CARRIER_CHARGES_JOB = 'shipping.collect-carrier-charges';
export const RECHECK_CARRIER_CHARGES_JOB = 'shipping.recheck-carrier-charges';

/**
 * Both run `CollectCarrierCharges` (rule `system`) per hosted Market. The first goes on every 15
 * minutes from where it stopped; the second reads the last days again once a day, for the charges
 * that had no booking when they came. Idempotent and safe to overlap. A failure throws, so the
 * scheduler logs that Market's run as failed and continues with the next.
 */
export function carrierChargesJobs(collect: CollectCarrierCharges): readonly JobDefinition[] {
  const job = (name: string, every: Temporal.Duration, recheck: boolean): JobDefinition => ({
    name,
    every,
    maxRunMs: 300_000,
    async run(context: JobContext): Promise<void> {
      const result = await collect.execute(context, { recheck });
      if (!result.ok) throw new Error(`${name} refused: ${result.error.code}`);
    },
  });
  return [
    job(COLLECT_CARRIER_CHARGES_JOB, Temporal.Duration.from({ minutes: 15 }), false),
    job(RECHECK_CARRIER_CHARGES_JOB, Temporal.Duration.from({ hours: 24 }), true),
  ];
}
