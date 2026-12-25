import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { Result } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { BackfillDiscountUses } from '../../application/use-cases/backfill-discount-uses.use-case';
import type { SyncDiscountUses } from '../../application/use-cases/sync-discount-uses.use-case';

export const SYNC_DISCOUNT_USES_JOB = 'reporting.sync-discount-uses';
export const RECONCILE_DISCOUNT_USES_JOB = 'reporting.reconcile-discount-uses';
export const BACKFILL_DISCOUNT_USES_JOB = 'reporting.backfill-discount-uses';

/** Runs one use case for a Market; a refusal or an order not written makes the run a failed one. */
async function runCounted(
  logger: Logger,
  job: string,
  context: JobContext,
  run: () => Promise<
    Result<{ readonly orders: number; readonly failedFacts: number }, { readonly code: string }>
  >,
): Promise<void> {
  const result = await run();
  if (!result.ok) throw new Error(`${job} refused: ${result.error.code}`);
  if (result.value.orders > 0 || result.value.failedFacts > 0) {
    logger.log({
      msg: job,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
      ...result.value,
    });
  }
  if (result.value.failedFacts > 0) {
    throw new Error(`${job}: ${result.value.failedFacts} fact(s) not written`);
  }
}

/**
 * The jobs of the discount uses (marketing plan PR 0.8; worker role). Every five minutes the last
 * hours are read again and the history goes on for a minute until it is all in; once a day the last
 * seven days are read again. The Market's system-actor context goes unchanged to the use cases (rule
 * `system`). Resumable and idempotent. Logs counts only.
 */
export function discountUsesJobs(
  sync: SyncDiscountUses,
  backfill: BackfillDiscountUses,
): JobDefinition[] {
  const logger = new Logger('DiscountUsesJobs');
  return [
    {
      name: SYNC_DISCOUNT_USES_JOB,
      every: Temporal.Duration.from({ minutes: 5 }),
      maxRunMs: 180_000,
      runAtStart: true,
      run: (context) =>
        runCounted(logger, SYNC_DISCOUNT_USES_JOB, context, () =>
          sync.execute(context, { span: 'recent', job: SYNC_DISCOUNT_USES_JOB }),
        ),
    },
    {
      name: RECONCILE_DISCOUNT_USES_JOB,
      every: Temporal.Duration.from({ hours: 24 }),
      maxRunMs: 600_000,
      run: (context) =>
        runCounted(logger, RECONCILE_DISCOUNT_USES_JOB, context, () =>
          sync.execute(context, { span: 'week', job: RECONCILE_DISCOUNT_USES_JOB }),
        ),
    },
    {
      name: BACKFILL_DISCOUNT_USES_JOB,
      every: Temporal.Duration.from({ minutes: 5 }),
      maxRunMs: 180_000,
      runAtStart: true,
      run: (context) =>
        runCounted(logger, BACKFILL_DISCOUNT_USES_JOB, context, () =>
          backfill.execute(context, {}),
        ),
    },
  ];
}
