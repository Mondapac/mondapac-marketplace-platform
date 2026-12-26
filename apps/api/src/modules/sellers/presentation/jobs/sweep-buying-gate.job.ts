import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { SweepBuyingGate } from '../../application/use-cases/sweep-buying-gate.use-case';

/** The job's name. */
export const SWEEP_BUYING_GATE_JOB = 'sellers.sweep-buying-gate';

/**
 * `sellers.sweep-buying-gate`, every five minutes: the scheduler's system-actor context of each
 * hosted Market goes unchanged to `SweepBuyingGate` (rule `system`). Safe to run twice and
 * concurrently. A failed seller throws at the end, so the run is logged as failed; the next one
 * takes it again.
 */
export function sweepBuyingGateJob(sweep: SweepBuyingGate): JobDefinition {
  const logger = new Logger('SellersSweepBuyingGateJob');
  return {
    name: SWEEP_BUYING_GATE_JOB,
    every: Temporal.Duration.from({ minutes: 5 }),
    // The run after the switch goes on may close thousands of sellers, one write each. More than two
    // minutes would put the job in the scheduler's lane of long jobs, where it waits behind imports.
    maxRunMs: 120_000,
    async run(context: JobContext): Promise<void> {
      const result = await sweep.execute(context);
      if (!result.ok) throw new Error(`${SWEEP_BUYING_GATE_JOB} refused`);
      logger.log({
        msg: SWEEP_BUYING_GATE_JOB,
        marketId: context.market.marketId,
        correlationId: context.correlationId,
        ...result.value,
      });
      if (result.value.failed > 0) {
        throw new Error(`${SWEEP_BUYING_GATE_JOB}: ${result.value.failed} sellers failed`);
      }
    },
  };
}
