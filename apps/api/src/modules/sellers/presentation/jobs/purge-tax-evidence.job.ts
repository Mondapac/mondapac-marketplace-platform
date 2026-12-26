import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { PurgeTaxEvidence } from '../../application/use-cases/purge-tax-evidence.use-case';

/** The job's name. */
export const PURGE_TAX_EVIDENCE_JOB = 'sellers.purge-tax-evidence';

/**
 * `sellers.purge-tax-evidence`, every six hours: for each hosted Market, the scheduler's
 * system-actor context goes unchanged to `PurgeTaxEvidence` (rule `system`). Safe to run twice and
 * concurrently. A refusal throws, so the scheduler logs that Market's run as failed.
 */
export function purgeTaxEvidenceJob(purge: PurgeTaxEvidence): JobDefinition {
  const logger = new Logger('SellersPurgeTaxEvidenceJob');
  return {
    name: PURGE_TAX_EVIDENCE_JOB,
    every: Temporal.Duration.from({ hours: 6 }),
    async run(context: JobContext): Promise<void> {
      const result = await purge.execute(context);
      if (!result.ok) throw new Error(`${PURGE_TAX_EVIDENCE_JOB} refused: ${result.error.code}`);
      logger.log({
        msg: PURGE_TAX_EVIDENCE_JOB,
        marketId: context.market.marketId,
        correlationId: context.correlationId,
        ...result.value,
      });
    },
  };
}
