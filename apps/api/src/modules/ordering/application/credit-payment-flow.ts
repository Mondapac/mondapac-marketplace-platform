import { Logger } from '@nestjs/common';
import { err, money, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type { WalletFailure } from '../../wallet';
import { creditOf, type OrderState } from '../domain/order';
import type { OrderingDependencies } from './checkout-flow';

// The store credit of an order around its payment (marketing 3.1b part 2). Checkout holds the credit;
// here it is taken when the card holds its own part, or given back when the order is cancelled. Every
// key comes from the order, so each step can be repeated. The wallet takes these from the system
// actor alone: both callers (the payment events and the worker) act as the system.

const logger = new Logger('OrderCredit');

/** Refusals that no retry can change: the credit cannot be taken, so the order is not paid. */
const FINAL: ReadonlySet<WalletFailure['code']> = new Set<WalletFailure['code']>([
  'wallet.hold-expired',
  'wallet.hold-not-held',
  'wallet.not-found',
  'wallet.frozen',
  'wallet.disabled',
  'wallet.account-not-active',
]);

const settling = (order: OrderState, step: 'capture' | 'release') => ({
  customerAccountId: order.accountId,
  orderId: order.id,
  idempotencyKey: `ordering:${order.id}:credit-${step}`,
});

/** A wallet that throws did not answer: nothing is known, the caller tries again. */
async function answerOf<T>(
  ask: Promise<Result<T, WalletFailure>>,
): Promise<Result<T, WalletFailure>> {
  try {
    return await ask;
  } catch {
    return err({ code: 'wallet.unavailable' });
  }
}

/**
 * Takes the credit held for the order, for good. `refused`: it can never be taken (the hold is gone or
 * expired, or the wallet was stopped), so the card must be released and the order cancelled. `retry`:
 * nothing is decided; a refusal that can only be a fault of ours is one of these, with an error line,
 * never a silent cancel. An order without credit is `taken`.
 */
export async function takeCredit(
  deps: OrderingDependencies,
  context: CallContext,
  order: OrderState,
): Promise<'taken' | 'refused' | 'retry'> {
  if (creditOf(order) === 0n) return 'taken';
  const taken = await answerOf(deps.wallet.captureHold(context, settling(order, 'capture')));
  const fields = {
    marketId: context.market.marketId,
    correlationId: context.correlationId,
    orderId: order.id,
  };
  if (taken.ok) {
    if (taken.value.amount.amount === creditOf(order)) return 'taken';
    // The hold is not the order's credit: never confirm on it. A person must look (the alert of
    // the finishing job).
    logger.error({ msg: 'ordering.order-credit.amount-differs', ...fields });
    return 'retry';
  }
  const { code } = taken.error;
  if (FINAL.has(code)) {
    logger.warn({ msg: 'ordering.order-credit.refused', ...fields, code });
    return 'refused';
  }
  if (code !== 'wallet.unavailable') {
    logger.error({ msg: 'ordering.order-credit.failed', ...fields, code });
  }
  return 'retry';
}

export type CancelledCreditOutcome =
  /** The hold was released. */
  | 'released'
  /** The credit had been taken: all of it was given back. */
  | 'returned'
  /** No credit, no hold, or a hold that ended before: nothing was owed. */
  | 'nothing';

/**
 * Gives a cancelled order's credit back: a hold is released, taken credit is returned in full. A paid
 * order is left alone (its refunds give the credit back). Any refusal is answered as it is: the
 * event is delivered again, and an attempt that never succeeds is dead-lettered with an alert.
 */
export async function settleCancelledCredit(
  deps: OrderingDependencies,
  context: CallContext,
  orderId: Id<'Order'>,
): Promise<Result<CancelledCreditOutcome, WalletFailure>> {
  const read = await deps.unitOfWork.run<OrderState | null, never>(
    context.market,
    async () => ok(await deps.orders.findById(context.market, orderId)),
    { readOnly: true },
  );
  const order = read.ok ? read.value : null;
  if (order === null || order.status !== 'cancelled' || creditOf(order) === 0n) {
    return ok('nothing');
  }
  const released = await answerOf(deps.wallet.releaseHold(context, settling(order, 'release')));
  if (released.ok) return ok('released');
  // Checkout stopped before it held anything.
  if (released.error.code === 'wallet.not-found') return ok('nothing');
  if (released.error.code !== 'wallet.hold-not-held') return released;
  const returned = await answerOf(
    deps.wallet.returnCredit(context, {
      customerAccountId: order.accountId,
      orderId: order.id,
      amount: money(creditOf(order), order.total.currency),
      reasonCode: 'order-cancelled',
      idempotencyKey: `ordering:${order.id}:credit-return`,
    }),
  );
  if (returned.ok) return ok('returned');
  // Released or expired before: the customer has it already.
  return returned.error.code === 'wallet.hold-not-captured' ? ok('nothing') : returned;
}
