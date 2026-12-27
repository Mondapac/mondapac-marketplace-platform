import { Temporal } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { CheckBooks } from '../../application/use-cases/check-books.use-case';
import type { CheckMoney } from '../../application/use-cases/check-money.use-case';
import type { ReconcileInstructions } from '../../application/use-cases/reconcile-instructions.use-case';
import type { RunPayouts } from '../../application/use-cases/run-payouts.use-case';

export const PAYOUT_RUN_JOB = 'commission-payouts.payout-run';
export const RECONCILE_INSTRUCTIONS_JOB = 'commission-payouts.reconcile-instructions';
export const CHECK_MONEY_JOB = 'commission-payouts.check-money';
export const CHECK_BOOKS_JOB = 'commission-payouts.check-books';

/**
 * `commission-payouts.payout-run`, every 15 minutes: for each hosted Market the scheduler holds an
 * advisory lock on (Market, job) and hands in its system-actor context, which goes unchanged to
 * `RunPayouts` (rule `system`). The run works at most 100 sellers per batch; the log carries
 * counts only, never an amount.
 */
export function payoutRunJob(run: RunPayouts): JobDefinition {
  return {
    name: PAYOUT_RUN_JOB,
    every: Temporal.Duration.from({ minutes: 15 }),
    async run(context: JobContext): Promise<void> {
      const result = await run.execute(context, {});
      if (!result.ok) throw new Error(`${PAYOUT_RUN_JOB} refused: ${result.error.code}`);
    },
  };
}

/**
 * `commission-payouts.reconcile-instructions`, every 5 minutes: asks payments by key what became
 * of the payouts it was asked to pay, fences a send that never got an answer, and closes a fenced
 * one after the quarantine (design 3.6).
 */
export function reconcileInstructionsJob(reconcile: ReconcileInstructions): JobDefinition {
  return {
    name: RECONCILE_INSTRUCTIONS_JOB,
    every: Temporal.Duration.from({ minutes: 5 }),
    async run(context: JobContext): Promise<void> {
      const result = await reconcile.execute(context, {});
      if (!result.ok) {
        throw new Error(`${RECONCILE_INSTRUCTIONS_JOB} refused: ${result.error.code}`);
      }
    },
  };
}

/**
 * `commission-payouts.check-money`, every hour: the first tick after three o'clock in the Market's
 * zone compares the books with Stripe, the others only do what that night still misses (design
 * 4.9a). It asks nothing of Stripe after eight and a half minutes, so the lock covers it.
 */
export function checkMoneyJob(check: CheckMoney): JobDefinition {
  return {
    name: CHECK_MONEY_JOB,
    every: Temporal.Duration.from({ hours: 1 }),
    maxRunMs: 600_000,
    async run(context: JobContext): Promise<void> {
      const result = await check.execute(context, {});
      if (!result.ok) throw new Error(`${CHECK_MONEY_JOB} refused: ${result.error.code}`);
    },
  };
}

/**
 * `commission-payouts.check-books`, every hour: once a night, from three o'clock in the Market's
 * zone, it compares our own books with each other (design 4.9b). It reads nothing after eight
 * minutes, so the lock covers it.
 */
export function checkBooksJob(check: CheckBooks): JobDefinition {
  return {
    name: CHECK_BOOKS_JOB,
    every: Temporal.Duration.from({ hours: 1 }),
    maxRunMs: 600_000,
    async run(context: JobContext): Promise<void> {
      const result = await check.execute(context, {});
      if (!result.ok) throw new Error(`${CHECK_BOOKS_JOB} refused: ${result.error.code}`);
    },
  };
}
