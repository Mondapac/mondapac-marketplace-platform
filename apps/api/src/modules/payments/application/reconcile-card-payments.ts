import { Logger } from '@nestjs/common';
import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';
import type { UnconfirmedPayment } from '../../ordering';
import { cancelEmpty, confirmHeld, type Applied } from './apply-flow';
import { ownCardPaymentOrder } from './card-intent';
import type { PaymentsDependencies } from './payments-dependencies';

const JOB = 'payments.reconcile-card-payments';

const logger = new Logger('ReconcileCardPayments');

export interface CardPaymentsReconciled {
  /** Settled now, though no event of Stripe said so. */
  readonly confirmed: number;
  readonly cancelled: number;
  /** Not decided: the buyer can still finish it, or Stripe or ordering could not say. */
  readonly waiting: number;
}

/**
 * `reconcile-card-payments`: asks Stripe about every order whose card payment no event told us about,
 * and settles it as that event would. Webhooks can be lost for good (our endpoint or its secret was wrong
 * for longer than Stripe repeats them); the order then kept its stock and the buyer's money was held.
 * Ordering hands each order out for this run alone and decides when it is looked at again, and it tells
 * the admins about one that nobody can settle. A buyer still at the bank's page is left alone: the
 * safety sweep ends an order left there.
 */
export async function reconcileCardPayments(
  deps: PaymentsDependencies,
  context: CallContext,
): Promise<Result<CardPaymentsReconciled, AccessDenied>> {
  const due = await deps.ordering.claimUnconfirmedPayments(context);
  if (!due.ok) return due;
  let confirmed = 0;
  let cancelled = 0;
  for (const waiting of due.value) {
    let outcome: Applied | 'not-ours';
    try {
      outcome = await reconcileOne(deps, context, waiting);
    } catch (error) {
      // The next order goes on; this one has its next try already.
      logger.error({ msg: `${JOB}.threw`, ...fieldsOf(context, waiting), err: error });
      continue;
    }
    if (outcome === 'confirmed' || outcome === 'already-confirmed') confirmed += 1;
    else if (outcome === 'cancelled' || outcome === 'voided') cancelled += 1;
    else if (outcome === 'not-ours' || outcome === 'rejected' || outcome === 'failed') {
      logger.error({ msg: `${JOB}.${outcome}`, ...fieldsOf(context, waiting) });
    }
  }
  return ok({ confirmed, cancelled, waiting: due.value.length - confirmed - cancelled });
}

async function reconcileOne(
  deps: PaymentsDependencies,
  context: CallContext,
  waiting: UnconfirmedPayment,
): Promise<Applied | 'not-ours'> {
  const read = await deps.reader.readPaymentIntent(waiting.paymentIntentId);
  if (!read.ok) return read.error.code === 'payment.provider-unavailable' ? 'retry' : 'rejected';
  const intent = read.value;
  const orderId = ownCardPaymentOrder(
    intent,
    waiting.paymentIntentId,
    context.market,
    deps.liveMode,
  );
  if (orderId !== waiting.orderId) return 'not-ours';
  // The first try: how often it is repeated from here is counted by ordering.
  const confirmed = await confirmHeld(deps, context, intent, orderId, 1);
  return confirmed === 'ignored' ? cancelEmpty(deps, context, intent, orderId) : confirmed;
}

/** Our own ids only. */
function fieldsOf(context: CallContext, waiting: UnconfirmedPayment) {
  return {
    marketId: context.market.marketId,
    correlationId: context.correlationId,
    orderId: waiting.orderId,
  };
}
