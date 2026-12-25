import { Logger } from '@nestjs/common';
import { money, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type { WalletFailure } from '../../wallet';
import { RefundSettled } from '../domain/audit';
import { OrderCreditStuck, RefundSucceeded } from '../domain/events';
import type { Refund, RefundState } from '../domain/refund';
import type { OrderingDependencies } from './checkout-flow';

// The store credit part of a refund (marketing 3.1b). Only the worker gives credit back: the wallet
// takes it from the system actor alone, and a request never acts as the system. So a refund with a
// credit part stays pending after the admin's, seller's or buyer's request, and
// `ordering.settle-refunds` finishes it within minutes: the card part first (refund-flow.ts), then
// this. The wallet key comes from the refund and never expires, so a crash between the wallet and
// our own write is repaired by asking again: the same journal, never a second return.

export interface Settled {
  readonly state: RefundState;
  readonly refund: Refund;
  readonly creditNoteId: Id<'CreditNote'> | null;
}

/** How long a refund waits after the wallet refused its credit for a reason a retry won't mend. */
const REFUSED_RETRY = Temporal.Duration.from({ hours: 24 });
/** The wait after a wallet that did not answer: as long as the refund waited so far, within these. */
const NO_ANSWER_RETRY = { least: 5 * 60_000, most: 60 * 60_000 };
/** A wallet that does not answer for this long is brought to the admins. */
const NO_ANSWER_ALERT_MS = 2 * 60 * 60_000;

const logger = new Logger('RefundCredit');

/**
 * Marks a pending refund succeeded, with its credit note, audit and event, in one unit. Answers it
 * still pending when another run settled it first.
 */
export async function finishRefund(
  deps: OrderingDependencies,
  context: CallContext,
  refund: Refund,
  stripeRefundId: string | null,
  at: Temporal.Instant,
): Promise<Settled> {
  const creditNoteId = deps.ids.next<'CreditNote'>();
  const done = await deps.unitOfWork.run<boolean, never>(context.market, async () => {
    const marked = await deps.refunds.markSucceeded(context.market, refund, stripeRefundId, {
      id: creditNoteId,
      issuedAt: at,
    });
    if (marked) {
      await deps.audit.record(
        context,
        RefundSettled.entry(refund.id, { after: { outcome: 'succeeded', creditNoteId } }),
      );
      await deps.outbox.append(context, [
        RefundSucceeded.record({
          aggregateId: refund.id,
          aggregateVersion: 1,
          occurredAt: at,
          payload: {
            orderId: refund.orderId,
            sellerOrderId: refund.sellerOrderId,
            refundId: refund.id,
          },
        }),
      ]);
    }
    return ok(marked);
  });
  return done.ok && done.value
    ? {
        state: 'succeeded',
        refund: { ...refund, state: 'succeeded', stripeRefundId, settledAt: at },
        creditNoteId,
      }
    : { state: 'pending', refund, creditNoteId: null };
}

/**
 * Gives back the credit part of a refund whose card part is done (or that has none), then settles
 * it. Rule: only with the worker's system context. A wallet that does not answer is asked again after
 * a wait that grows to an hour, so refunds that wait for it never keep others (whose Stripe key is
 * forgotten in a day) out of the worker's batch. Any other refusal (a closed wallet above all) is
 * tried once a day. The admins get one notice, for a refusal at once and for no answer after two
 * hours. The refund never fails and never goes to the card instead.
 */
export async function settleCredit(
  deps: OrderingDependencies,
  context: CallContext,
  refund: Refund,
  accountId: Id<'Account'>,
): Promise<Settled> {
  const fields = {
    marketId: context.market.marketId,
    correlationId: context.correlationId,
    refundId: refund.id,
  };
  let returned: Result<unknown, WalletFailure>;
  try {
    returned = await deps.wallet.returnCredit(context, {
      customerAccountId: accountId,
      orderId: refund.orderId,
      amount: money(refund.credit, refund.currency),
      reasonCode: 'order-refund',
      idempotencyKey: `ordering:${refund.id}:credit-return`,
    });
  } catch (error: unknown) {
    logger.warn({
      msg: 'ordering.refund-credit.no-answer',
      ...fields,
      error: error instanceof Error ? error.name : 'unknown',
    });
    returned = { ok: false, error: { code: 'wallet.unavailable' } };
  }
  const at = deps.clock.now();
  if (returned.ok) return finishRefund(deps, context, refund, refund.stripeRefundId, at);
  const noAnswer = returned.error.code === 'wallet.unavailable';
  const waitedMs =
    at.epochMilliseconds - (refund.cardSettledAt ?? refund.requestedAt).epochMilliseconds;
  const wait = noAnswer
    ? {
        milliseconds: Math.min(Math.max(waitedMs, NO_ANSWER_RETRY.least), NO_ANSWER_RETRY.most),
      }
    : REFUSED_RETRY;
  const tellAdmins = !noAnswer || waitedMs >= NO_ANSWER_ALERT_MS;
  if (!noAnswer) {
    logger.error({ msg: 'ordering.refund-credit.refused', ...fields, code: returned.error.code });
  }
  await deps.unitOfWork.run<true, never>(context.market, async () => {
    const first = await deps.refunds.postponeCredit(
      context.market,
      refund,
      at.add(wait),
      tellAdmins ? at : null,
    );
    if (first) {
      await deps.outbox.append(context, [
        OrderCreditStuck.record({
          aggregateId: deps.ids.next(),
          aggregateVersion: 1,
          occurredAt: at,
          payload: { orderId: refund.orderId, step: 'refund' },
        }),
      ]);
    }
    return ok(true as const);
  });
  return {
    state: 'pending',
    refund: { ...refund, attempts: refund.attempts + 1 },
    creditNoteId: null,
  };
}
