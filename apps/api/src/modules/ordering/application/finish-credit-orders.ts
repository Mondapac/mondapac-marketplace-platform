import { Logger } from '@nestjs/common';
import { ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { UnconfirmedPayment } from '../contracts/ordering.facade';
import { OrderPaymentStuck } from '../domain/events';
import type { OrderState } from '../domain/order';
import type { OrderingDependencies } from './checkout-flow';
import { completePayment, FINISH_AFTER } from './payment-flow';
import type { PaymentIntentState } from './ports/checkout-gateway';
import type { PaymentToConfirm, PaymentToFinish } from './ports/order.repository';

const logger = new Logger('FinishCreditOrders');

/** How many orders one run looks at. */
export const FINISH_BATCH = 20;

/** The runs without success after which the admins are told, once. */
export const FINISH_ALERT_ATTEMPTS = 10;

/**
 * The same for an order of which no payment event came. Its fifteenth try is hours after checkout, long
 * after the safety sweep ended every order whose buyer just left the bank's page, so the admins only
 * hear of an order that nobody can settle.
 */
export const CONFIRM_ALERT_ATTEMPTS = 15;

/** The wait between the first {@link FINISH_ALERT_ATTEMPTS} runs of an order. */
const FIRST_WAIT_MINUTES = 5;
const LONGEST_WAIT_MINUTES = 6 * 60;

/** Every five minutes at first; after the admins were told the wait doubles, up to six hours. */
export function finishWait(attempts: number): Temporal.Duration {
  const doublings = Math.min(Math.max(attempts - FINISH_ALERT_ATTEMPTS, 0), 10);
  return Temporal.Duration.from({
    minutes: Math.min(FIRST_WAIT_MINUTES * 2 ** doublings, LONGEST_WAIT_MINUTES),
  });
}

/** The states of a PaymentIntent whose money was taken. */
const TAKEN: ReadonlySet<PaymentIntentState> = new Set(['taken', 'returned', 'part-returned']);

/** What one run did. */
export interface CreditOrdersFinished {
  readonly confirmed: number;
  /** Could not be fulfilled: the card was released and the order cancelled. */
  readonly voided: number;
  /** Still open; tried again later. */
  readonly waiting: number;
}

/**
 * `ordering.finish-credit-orders`: finishes every order whose money is held (by the card, the wallet
 * or both) but that was not confirmed ten minutes later. Its money may be taken already, and Stripe
 * may have stopped repeating its event, so nobody else would finish it. The name is from the time it
 * looked at orders with store credit only. It runs the very steps of the payment
 * event with the same keys. It never gives up by itself: the wait grows, and the admins get one
 * notice when the tenth run did not help.
 */
export async function finishCreditOrders(
  deps: OrderingDependencies,
  context: CallContext,
): Promise<Result<CreditOrdersFinished, never>> {
  const counts = { confirmed: 0, voided: 0, waiting: 0 };
  const due = await deps.unitOfWork.run<readonly PaymentToFinish[], never>(
    context.market,
    async () =>
      ok(await deps.orders.findPaymentsToFinish(context.market, deps.clock.now(), FINISH_BATCH)),
    { readOnly: true },
  );
  if (!due.ok) return due;
  for (const waiting of due.value) {
    let outcome: 'confirmed' | 'voided' | 'waiting' = 'waiting';
    // One order that fails never keeps the ones behind it waiting.
    try {
      if (!(await claimTry(deps, context, waiting, 'authorised', FINISH_ALERT_ATTEMPTS))) continue;
      const read = await deps.unitOfWork.run<OrderState | null, never>(
        context.market,
        async () => ok(await deps.orders.findById(context.market, waiting.orderId)),
        { readOnly: true },
      );
      const order = read.ok ? read.value : null;
      if (order?.status !== 'pending-payment') continue;
      // Money the card already paid decides what a store without an acceptance deadline means. Credit
      // alone never does: it goes back whole when the order is cancelled.
      const intent = order.stripePaymentIntentId;
      const card = intent === null ? null : await deps.gateway.paymentIntentState(intent);
      if (card === null || card.ok) {
        const done = await completePayment(deps, context, order, {
          paymentIntentId: intent,
          // Also when it went back since: completePayment then ends the order or waits.
          captured: card !== null && TAKEN.has(card.value),
          attempt: waiting.attempts + 1,
        });
        if (done.ok) outcome = done.value === 'voided' ? 'voided' : 'confirmed';
      }
    } catch (error: unknown) {
      logger.error({
        msg: 'ordering.finish-credit-orders.failed',
        marketId: context.market.marketId,
        correlationId: context.correlationId,
        orderId: waiting.orderId,
        error: error instanceof Error ? error.name : 'unknown',
      });
    }
    counts[outcome] += 1;
  }
  return ok(counts);
}

/**
 * Takes one try of the order: the next time is written before the work, so a crash or a second
 * worker never repeats an order at once, and an order that cannot even be read moves back in the queue. The admins' notice is written with it when the tries
 * before were all in vain. False when another run took it or it was settled meanwhile.
 */
async function claimTry(
  deps: OrderingDependencies,
  context: CallContext,
  waiting: PaymentToFinish,
  paymentState: 'authorised' | 'none',
  alertAfter: number,
): Promise<boolean> {
  const claimed = await deps.unitOfWork.run<boolean, never>(context.market, async () => {
    const now = deps.clock.now();
    const next = now.add(finishWait(waiting.attempts));
    if (!(await deps.orders.claimPaymentFinish(context.market, waiting, next, paymentState))) {
      return ok(false);
    }
    if (waiting.attempts === alertAfter) {
      await deps.outbox.append(context, [
        OrderPaymentStuck.record({
          aggregateId: deps.ids.next(),
          aggregateVersion: 1,
          occurredAt: now,
          payload: { orderId: waiting.orderId },
        }),
      ]);
    }
    return ok(true);
  });
  return claimed.ok && claimed.value;
}

/**
 * `ordering.claim-unconfirmed-payments`: the orders still waiting for their card payment ten minutes
 * after checkout named its PaymentIntent, and then less and less often, for payments to ask Stripe about:
 * the event of a payment can be lost. Each is taken for this caller alone. An order that an API node of
 * an earlier version stored has no time to be looked at and is queued first.
 */
export async function claimUnconfirmedPayments(
  deps: OrderingDependencies,
  context: CallContext,
): Promise<Result<readonly UnconfirmedPayment[], never>> {
  // One row another unit holds makes this fail; the orders that are due go on, the next run tries again.
  try {
    await deps.unitOfWork.run<true, never>(context.market, async () => {
      const now = deps.clock.now();
      await deps.orders.queueForgottenPayments(context.market, now.subtract(FINISH_AFTER), now);
      return ok(true as const);
    });
  } catch (error: unknown) {
    logger.error({
      msg: 'ordering.claim-unconfirmed-payments.queue-failed',
      marketId: context.market.marketId,
      correlationId: context.correlationId,
      error: error instanceof Error ? error.name : 'unknown',
    });
  }
  const due = await deps.unitOfWork.run<readonly PaymentToConfirm[], never>(
    context.market,
    async () =>
      ok(await deps.orders.findPaymentsToConfirm(context.market, deps.clock.now(), FINISH_BATCH)),
    { readOnly: true },
  );
  if (!due.ok) return due;
  const claimed: UnconfirmedPayment[] = [];
  for (const waiting of due.value) {
    // One order that fails never keeps the ones behind it waiting.
    try {
      if (await claimTry(deps, context, waiting, 'none', CONFIRM_ALERT_ATTEMPTS)) {
        claimed.push({ orderId: waiting.orderId, paymentIntentId: waiting.paymentIntentId });
      }
    } catch (error: unknown) {
      logger.error({
        msg: 'ordering.claim-unconfirmed-payments.failed',
        marketId: context.market.marketId,
        correlationId: context.correlationId,
        orderId: waiting.orderId,
        error: error instanceof Error ? error.name : 'unknown',
      });
    }
  }
  return ok(claimed);
}
