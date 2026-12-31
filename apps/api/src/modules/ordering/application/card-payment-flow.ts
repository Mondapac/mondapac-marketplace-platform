import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Money, Result, Temporal } from '@mondapac/shared-kernel';
import { isActingAs } from '../../../platform/authz';
import {
  cardPaymentMayHoldMoney,
  isAcceptedCard,
  isConfirmationToken,
  parseExpectedTotal,
  PAYMENT_ATTEMPTS_PER_WINDOW,
} from '../domain/card-payment';
import {
  placeOrder,
  type OrderingDependencies,
  type PaymentStep,
  type PricedCheckout,
  type StartCheckoutFailure,
  type StartCheckoutInput,
} from './checkout-flow';
import { FINISH_AFTER } from './payment-flow';
import { cardDueOf, type OrderState } from '../domain/order';
import { creditOnlyStep } from './credit-only-payment';
import type { CardPaymentAnswer } from './ports/checkout-gateway';

/**
 * What the customer sends to pay by card on the MondaPac page: the address, notes, delivery
 * choices and discount code of checkout, the ConfirmationToken the browser got from Stripe's
 * Payment Element (the only thing of the card that reaches the server) and, optionally, the total
 * the buyer saw. No price, fee, discount or tax is ever taken from the client.
 */
export interface PayByCardInput extends StartCheckoutInput {
  /** Not needed, and not read, when store credit pays the whole order. */
  readonly confirmationToken?: unknown;
  readonly expectedTotal?: unknown;
  /**
   * True: pay with store credit as far as it goes, the card pays the rest. Then `expectedTotal` and
   * `expectedCredit`, the credit the buyer saw, are required; both are only compared with what the
   * server works out, so the card never pays more than the buyer agreed to.
   */
  readonly useCredit?: unknown;
  readonly expectedCredit?: unknown;
}

export interface CardPaymentStarted {
  readonly orderId: Id<'Order'>;
  /**
   * `authorised`: the card holds the money; the order is confirmed a moment later, when Stripe's
   * signed event arrives (poll the order); the same when store credit pays the whole order, which no
   * card confirms. `requires-action`: finish the bank's check in the
   * browser with `clientSecret`, then poll the order.
   */
  readonly status: CardPaymentAnswer['status'];
  /** Set only for `requires-action`; a secret of the browser session: never stored or logged. */
  readonly clientSecret: string | null;
  readonly payBy: Temporal.Instant;
  readonly total: Money;
}

/**
 * `pay-by-card`: the checkout of {@link placeOrder} with a card payment step. The server prices
 * the whole order; a total the buyer saw that differs is refused before anything is reserved; the
 * card brand is read from Stripe, not from the client; one manual-capture PaymentIntent is
 * created with the order's own key. Nothing is captured here: ordering captures after the stock
 * is committed, when the signed event arrives.
 */
export async function payByCard(
  deps: OrderingDependencies,
  context: CallContext,
  accountId: Id<'Account'>,
  input: PayByCardInput,
): Promise<Result<CardPaymentStarted, StartCheckoutFailure>> {
  const expected = parseExpectedTotal(input?.expectedTotal);
  if (!expected.ok) {
    return err({ code: 'validation.failed', fields: [{ path: 'expectedTotal', code: 'format' }] });
  }
  const useCredit = input?.useCredit ?? false;
  if (typeof useCredit !== 'boolean') {
    return err({ code: 'validation.failed', fields: [{ path: 'useCredit', code: 'type' }] });
  }
  // With credit both amounts are the buyer's agreement: without the total, a total that rose would
  // be charged to the card unseen.
  if (useCredit && expected.total === null) {
    return err({
      code: 'validation.failed',
      fields: [{ path: 'expectedTotal', code: 'required' }],
    });
  }
  const credit = parseExpectedTotal(useCredit ? input.expectedCredit : null);
  if (!credit.ok || (useCredit && (credit.total === null || credit.total.amount === 0n))) {
    return err({
      code: 'validation.failed',
      fields: [
        {
          path: 'expectedCredit',
          code: input.expectedCredit === undefined ? 'required' : 'format',
        },
      ],
    });
  }
  // Credit for the whole total (the precheck holds both to the server's own amounts): no card is asked
  // for, and one that is sent is never read.
  const coveredByCredit =
    credit.total !== null &&
    credit.total.amount === expected.total?.amount &&
    credit.total.currency === expected.total.currency;
  const token = input?.confirmationToken;
  if (!coveredByCredit && !isConfirmationToken(token)) {
    return err({
      code: 'validation.failed',
      fields: [{ path: 'confirmationToken', code: token === undefined ? 'required' : 'format' }],
    });
  }
  // Nobody spends a customer's credit for them (marketing 3.1, R6).
  if (useCredit && isActingAs(context.actor)) return err({ code: 'access.denied' });
  // Each attempt reserves stock and calls Stripe: a customer has a few per window. A counter that
  // cannot be read refuses the attempt (fail closed).
  try {
    const counted = await deps.attempts.count(`${context.market.marketId}:${accountId}`);
    if (counted.count > PAYMENT_ATTEMPTS_PER_WINDOW) {
      return throttled(deps, context, accountId, counted.retryAfterSeconds);
    }
  } catch {
    return err({ code: 'access.unavailable' });
  }

  const amountsMoved = (total: Money, priced: PricedCheckout): StartCheckoutFailure | null => {
    if (
      expected.total !== null &&
      (expected.total.amount !== total.amount || expected.total.currency !== total.currency)
    ) {
      return { code: 'ordering.price-changed', total };
    }
    // The card must never pay more than the buyer agreed to, nor their credit be used beyond it.
    const usable = priced.credit?.usable;
    if (
      credit.total !== null &&
      (usable?.amount !== credit.total.amount || usable.currency !== credit.total.currency)
    ) {
      return { code: 'ordering.credit-changed', credit: priced.credit };
    }
    return null;
  };

  if (coveredByCredit || !isConfirmationToken(token)) {
    const covered = await placeOrder(
      deps,
      context,
      accountId,
      input,
      creditOnlyStep(deps, context, (total, priced) =>
        Promise.resolve(amountsMoved(total, priced)),
      ),
    );
    if (!covered.ok) return covered;
    const { order, payBy, answer } = covered.value;
    return ok({
      orderId: order.id,
      status: answer.status,
      clientSecret: null,
      payBy,
      total: order.total,
    });
  }

  const step: PaymentStep<CardPaymentAnswer> = {
    ...(useCredit ? { credit: 'spend' as const } : {}),
    async precheck(total, priced) {
      const moved = amountsMoved(total, priced);
      if (moved !== null) return moved;
      const facts = await deps.gateway.readConfirmationToken(token);
      if (!facts.ok) {
        return facts.error.code === 'payment.provider-rejected'
          ? { code: 'validation.failed', fields: [{ path: 'confirmationToken', code: 'invalid' }] }
          : { code: 'ordering.payment-unavailable' };
      }
      if (facts.value.livemode || !isAcceptedCard(facts.value.methodType, facts.value.cardBrand)) {
        return { code: 'ordering.card-not-accepted' };
      }
      return null;
    },
    async charge({ order, returnUrl }) {
      const paid = await deps.gateway.payByCard({
        orderId: order.id,
        marketId: order.marketId,
        currency: order.total.currency,
        amount: cardDueOf(order),
        confirmationToken: token,
        returnUrl,
        idempotencyKey: order.stripeIdempotencyKey,
      });
      if (!paid.ok) {
        if (paid.error.code === 'payment.card-declined') {
          // The bank said no: stop the PaymentIntent Stripe made (best effort), nothing is charged.
          if (paid.error.paymentIntentId !== null) {
            await deps.gateway.voidAuthorisation(
              paid.error.paymentIntentId,
              `void-${paid.error.paymentIntentId}`,
            );
          }
          return err({ code: 'ordering.card-declined' } as const);
        }
        return err({ code: 'ordering.payment-unavailable' } as const);
      }
      const intentId = paid.value.paymentIntentId;
      return ok({
        link: (fresh) => ({ ...fresh, stripePaymentIntentId: intentId }),
        isLinked: (fresh) => fresh.stripePaymentIntentId === intentId,
        // Its event can be lost: the worker then asks Stripe itself.
        linked: (saved) =>
          deps.orders.schedulePaymentFinish(
            context.market,
            saved.id,
            deps.clock.now().add(FINISH_AFTER),
          ),
        answer: paid.value,
      });
    },
    async undo(charged) {
      await deps.gateway.voidAuthorisation(
        charged.answer.paymentIntentId,
        `void-${charged.answer.paymentIntentId}`,
      );
    },
  };

  const placed = await placeOrder(deps, context, accountId, input, step);
  if (!placed.ok) return placed;
  const { order, payBy, answer } = placed.value;
  return ok({
    orderId: order.id,
    status: answer.status,
    clientSecret: answer.status === 'requires-action' ? answer.clientSecret : null,
    payBy,
    total: order.total,
  });
}

/**
 * The answer to an attempt over the limit. The browser tells the buyer "nothing has been charged"
 * for `request.throttled`, so that is said only when no earlier card payment of the customer may
 * hold money (BUG-046: a second tab pressed Pay until the limit while the first payment was held).
 * Otherwise, or when the orders cannot be read, the answer is `ordering.payment-in-progress` with
 * the same wait: the buyer is told the payment is being confirmed and sent to their orders.
 * Nothing is reserved, stored or sent to Stripe either way.
 */
async function throttled(
  deps: OrderingDependencies,
  context: CallContext,
  accountId: Id<'Account'>,
  retryAfterSeconds: number,
): Promise<Result<never, StartCheckoutFailure>> {
  let holding: boolean;
  try {
    const pending = await deps.unitOfWork.run<readonly OrderState[], never>(
      context.market,
      async () => ok(await deps.orders.findPending(context.market, accountId)),
      { readOnly: true },
    );
    holding = !pending.ok || cardPaymentMayHoldMoney(pending.value, deps.clock.now()) !== null;
  } catch {
    holding = true;
  }
  return err(
    holding
      ? { code: 'ordering.payment-in-progress', retryAfterSeconds }
      : { code: 'request.throttled', retryAfterSeconds },
  );
}
