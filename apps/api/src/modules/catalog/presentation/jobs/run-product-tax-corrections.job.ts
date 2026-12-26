import { Temporal } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import {
  TAX_CORRECTION_TURN_MS,
  type ProductTaxCorrectionsRun,
} from '../../application/use-cases/product-tax-corrections-run.use-case';

/** The job's name (tax section PR 1.6). */
export const PRODUCT_TAX_CORRECTIONS_JOB = 'catalog.run-product-tax-corrections';

/**
 * `catalog.run-product-tax-corrections`: every few seconds per hosted Market, one turn on the batch
 * of tax corrections confirmed first (rule `system`). A tick with nothing due does one indexed read.
 * Safe to overlap with a late run of itself: the claim is a conditional write with a lease, and a
 * product is settled once per batch. A refusal throws, so the scheduler logs that Market's run as
 * failed and continues.
 */
export function runProductTaxCorrectionsJob(run: ProductTaxCorrectionsRun): JobDefinition {
  return {
    name: PRODUCT_TAX_CORRECTIONS_JOB,
    every: Temporal.Duration.from({ seconds: 5 }),
    maxRunMs: 10 * 60_000,
    async run(context: JobContext): Promise<void> {
      const result = await run.execute(context, { budgetMs: TAX_CORRECTION_TURN_MS });
      if (!result.ok) {
        throw new Error(`${PRODUCT_TAX_CORRECTIONS_JOB} refused: ${result.error.code}`);
      }
    },
  };
}
