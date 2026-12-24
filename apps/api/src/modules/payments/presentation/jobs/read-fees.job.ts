import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { ReadFees } from '../../application/use-cases/read-fees.use-case';

export const READ_FEES_JOB = 'payments.read-fees';

/**
 * `payments.read-fees`, every 30 seconds (worker role): for each hosted Market, the scheduler's
 * system-actor context goes unchanged to `ReadFees` (rule `system`). Safe to overlap: one run takes
 * an attempt, and a fee is stored once by its balance transaction. A fee given up is logged as an
 * error for an admin with our own ids only; the rest of the log is counts.
 */
export function readFeesJob(readFees: ReadFees): JobDefinition {
  const logger = new Logger('ReadFeesJob');
  return {
    name: READ_FEES_JOB,
    every: Temporal.Duration.from({ seconds: 30 }),
    maxRunMs: 90_000,
    async run(context: JobContext): Promise<void> {
      const result = await readFees.execute(context, {});
      if (!result.ok) throw new Error(`${READ_FEES_JOB} refused: ${result.error.code}`);
      const { read, charges, retried, threw, failed } = result.value;
      const fields = {
        marketId: context.market.marketId,
        correlationId: context.correlationId,
      };
      for (const subject of failed) {
        logger.error({ msg: `${READ_FEES_JOB}.failed`, ...fields, ...subject });
      }
      if (read + retried + threw + failed.length > 0) {
        logger.log({ msg: READ_FEES_JOB, ...fields, read, charges, retried, threw });
      }
    },
  };
}
