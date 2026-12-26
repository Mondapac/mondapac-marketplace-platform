import type { Logger } from '@nestjs/common';
import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import { PayoutAlert } from '../../../platform/security-events/security-event-catalogue';
import type { PayoutDependencies } from './payout-dependencies';

// What the two payout jobs (the run and the reconcile pass) share when an error stops them at one
// payout or seller: they alert an admin, within a bound, and go on with the others.

/**
 * The most failure alerts of one pass: a fault that every seller shares must not fill the security
 * feed and hide other money alerts. Every failure is in the log, with the seller.
 */
export const MAX_FAILURE_ALERTS = 10;
/**
 * When this many failures of one pass could not be written down either, the fault is not a seller's
 * (the database is gone, say) and the pass stops.
 */
export const MAX_UNRECORDED_FAILURES = 5;

/** What a pass counts about its failures. */
export interface FailureCounts {
  /** Failure alerts of this pass. */
  failureAlerts: number;
  /** Failures of which nothing could be written. */
  unrecorded: number;
}

/**
 * Some failures of a pass could not be written down, so it alerted no admin about them: the job is
 * reported as failed.
 */
export class PayoutFailuresUnrecordedError extends Error {
  constructor(readonly count: number) {
    super(`The payout job could not record ${count} failure(s)`);
    this.name = 'PayoutFailuresUnrecordedError';
  }
}

export interface PayoutFailure {
  readonly sellerId: Id<'Seller'>;
  readonly payoutId?: Id<'Payout'>;
  readonly reason: 'run-failed' | 'reconcile-failed';
}

/**
 * Raises the alert of one failure in a unit of its own, unless the pass has raised its most.
 * Answers whether it was attempted; never throws.
 */
export async function alertFailure(
  deps: PayoutDependencies,
  context: CallContext,
  logger: Logger,
  counts: FailureCounts,
  { sellerId, payoutId, reason }: PayoutFailure,
): Promise<boolean> {
  if (counts.failureAlerts >= MAX_FAILURE_ALERTS) return false;
  try {
    await deps.unitOfWork.run<true, never>(context.market, async () => {
      await deps.securityEvents.record(
        context,
        PayoutAlert.event({ payload: { sellerId, reason } }),
      );
      return ok(true as const);
    });
    counts.failureAlerts += 1;
  } catch (failure) {
    counts.unrecorded += 1;
    logger.error({
      msg: 'commission-payouts.failure-alert-failed',
      marketId: context.market.marketId,
      correlationId: context.correlationId,
      sellerId,
      payoutId,
      reason,
      err: failure,
    });
  }
  return true;
}
