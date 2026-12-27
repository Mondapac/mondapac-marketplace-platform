import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { RecheckRegisters } from '../../application/use-cases/recheck-registers.use-case';

/** The job's name. */
export const RECHECK_REGISTERS_JOB = 'sellers.recheck-registers';

/**
 * `sellers.recheck-registers`, every hour: the scheduler's system-actor context of each hosted Market goes
 * unchanged to `RecheckRegisters` (rule `system`). Safe to run twice and concurrently: a seller asked about
 * twice gets the later answer. A seller it could not ask about throws at the end, so that the run is
 * logged as failed.
 */
export function recheckRegistersJob(recheck: RecheckRegisters): JobDefinition {
  const logger = new Logger('SellersRecheckRegistersJob');
  return {
    name: RECHECK_REGISTERS_JOB,
    every: Temporal.Duration.from({ hours: 1 }),
    // The use case starts no call after 90 seconds. More than two minutes would put the job in the
    // scheduler's lane of long jobs.
    maxRunMs: 120_000,
    async run(context: JobContext): Promise<void> {
      const result = await recheck.execute(context);
      if (!result.ok) throw new Error(`${RECHECK_REGISTERS_JOB} refused`);
      if (result.value.stopped === 'no-register') return;
      logger.log({
        msg: RECHECK_REGISTERS_JOB,
        marketId: context.market.marketId,
        correlationId: context.correlationId,
        ...result.value,
      });
      if (result.value.failed > 0) {
        throw new Error(`${RECHECK_REGISTERS_JOB}: ${result.value.failed} sellers failed`);
      }
    },
  };
}
