import { err, money, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, PendingEvent, Result } from '@mondapac/shared-kernel';
import { isAcceptedCard } from '../domain/card-payment';
import { paidByAnother, SAME_CART_LOOKBACK } from '../domain/repeat-checkout';
import { cancelOrder, confirmOrder, type OrderState, type PaymentState } from '../domain/order';
import type { AuthorisedPayment, PaymentFailure } from '../contracts';
import { OutboxWriteRefusedError } from '../../../platform/events/outbox-writer';
import { OrderPaid, orderCancelledEvent } from '../domain/events';
import type { OrderingDependencies } from './checkout-flow';

// The internal path package 2 (the Stripe webhook receiver) calls, as the system actor, after it
// has verified the event and re-read the object from Stripe. Both operations are idempotent: a
// repeated delivery finds the order already settled and changes nothing.

export type ConfirmOutcome =
  /** Stock committed, money captured, order confirmed. */
  | 'confirmed'
  /** The order was already confirmed: nothing changed. */
  | 'already-confirmed'
  /** The order could not be fulfilled (cancelled, stock gone, amount differs): the hold was released. */
  | 'voided';

const COMMIT_ATTEMPTS = 3;
/** Tries to clear the ordered units from the cart when the cart changed at the same moment. */
const CLEAR_ATTEMPTS = 3;
const RETRY: Result<never, PaymentFailure> = err({ code: 'ordering.try-again' });

const isoId = (value: unknown): Id<'Order'> | null => {
  const parsed = typeof value === 'string' ? parseId<'Order'>(value) : null;
  return parsed !== null && parsed.ok ? parsed.value : null;
};

/** Reads the order, then writes one change under its version; a stale write asks for a retry. */
async function update(
  deps: OrderingDependencies,
  context: CallContext,
  orderId: Id<'Order'>,
  change: (order: OrderState) => OrderState | null,
  /** Events to write to the outbox, in the same unit, once the change is saved. */
  events?: (saved: OrderState) => readonly PendingEvent[],
  /** Further writes of the same unit, once the change is saved and before its events. */
  afterSave?: (saved: OrderState) => Promise<OrderState>,
): Promise<Result<OrderState | null, PaymentFailure>> {
  return deps.unitOfWork.run<OrderState | null, PaymentFailure>(context.market, async () => {
    const order = await deps.orders.findById(context.market, orderId);
    if (order === null) return err({ code: 'ordering.order-not-found' } as const);
    const next = change(order);
    if (next === null) return ok(null);
    const saved = await deps.orders.save(context.market, next);
    if (saved !== 'saved') return RETRY;
    const versioned = { ...next, version: next.version + 1 };
    const written = afterSave === undefined ? versioned : await afterSave(versioned);
    if (events !== undefined) {
      try {
        await deps.outbox.append(context, events(written));
      } catch (error) {
        // A refused event rolls the confirmation back; the caller counts a retry, not a throw.
        if (error instanceof OutboxWriteRefusedError) return RETRY;
        throw error;
      }
    }
    return ok(written);
  });
}

/** Voids the authorisation. A provider that cannot be reached asks the caller to retry. */
async function voidMoney(
  deps: OrderingDependencies,
  order: OrderState,
  paymentIntentId: string,
): Promise<boolean> {
  const done = await deps.gateway.voidAuthorisation(paymentIntentId, `void-${paymentIntentId}`);
  return done.ok;
}

/**
 * `confirm-payment`: the card holds the money (authorised). Stock first, money second:
 * 1. an order that is not pending, or whose amount differs, is voided, never captured;
 * 2. the inventory reservation is committed (the stock is now ordered);
 * 3. only then is the money captured, with a key derived from the order;
 * 4. the order is confirmed and the cart lines are cleared.
 * If the stock cannot be committed the authorisation is voided and the order cancelled; if the
 * capture is refused the commit is undone line by line.
 */
export async function confirmPayment(
  deps: OrderingDependencies,
  context: CallContext,
  input: AuthorisedPayment,
): Promise<Result<ConfirmOutcome, PaymentFailure>> {
  const orderId = isoId(input?.orderId);
  if (
    orderId === null ||
    typeof input.paymentIntentId !== 'string' ||
    input.paymentIntentId.length === 0 ||
    input.paymentIntentId.length > 255 ||
    (input.sessionId !== null &&
      (typeof input.sessionId !== 'string' || input.sessionId.length === 0))
  ) {
    return err({ code: 'validation.failed' });
  }
  const loaded = await deps.unitOfWork.run<OrderState, PaymentFailure>(
    context.market,
    async () => {
      const found = await deps.orders.findById(context.market, orderId);
      return found === null ? err({ code: 'ordering.order-not-found' } as const) : ok(found);
    },
    { readOnly: true },
  );
  if (!loaded.ok) return loaded;
  const order = loaded.value;
  // The payment must come from this order's own Checkout session, not another order's. A card
  // payment on our page has no session: the order must have none either (a hosted order is only
  // ever paid through its session), and the PaymentIntent checks below tell it from a second one.
  if (
    input.sessionId === null
      ? order.stripeSessionId !== null
      : order.stripeSessionId !== input.sessionId
  ) {
    return err({ code: 'validation.failed' });
  }

  if (order.status === 'confirmed') {
    // A second payment for an order that is already paid: release it, keep the first.
    if (order.stripePaymentIntentId === input.paymentIntentId) return ok('already-confirmed');
    return (await voidMoney(deps, order, input.paymentIntentId)) ? ok('voided') : RETRY;
  }
  const wrongAmount =
    input.amount?.currency !== order.total.currency || input.amount?.amount !== order.total.amount;
  // A card payment on our page is checked again here: the PaymentIntent may hold another card
  // than the token that was checked at checkout (the browser can confirm it with another one).
  const cardRefused =
    input.sessionId === null &&
    !isAcceptedCard(input.card?.methodType ?? '', input.card?.brand ?? null);
  if (order.status === 'cancelled' || wrongAmount || cardRefused) {
    if (!(await voidMoney(deps, order, input.paymentIntentId))) return RETRY;
    // A pending order is released only while no other payment is authorised on it.
    if (order.status === 'pending-payment' && order.paymentState !== 'none') return ok('voided');
    const settled =
      order.status === 'pending-payment'
        ? await release(deps, context, order, 'payment-failed', 'voided')
        : await update(deps, context, orderId, (o) =>
            o.stripePaymentIntentId === null
              ? { ...o, paymentState: 'voided', stripePaymentIntentId: input.paymentIntentId }
              : null,
          );
    return settled.ok ? ok('voided') : settled;
  }

  // Pending: remember the authorisation before anything else happens.
  // An order that already names its PaymentIntent (a card payment on our page links it at checkout)
  // is only ever authorised by that one: any other PaymentIntent is a second payment, voided below.
  const marked = await update(deps, context, orderId, (o) =>
    o.status === 'pending-payment' &&
    o.paymentState === 'none' &&
    (o.stripePaymentIntentId === null || o.stripePaymentIntentId === input.paymentIntentId)
      ? { ...o, paymentState: 'authorised', stripePaymentIntentId: input.paymentIntentId }
      : null,
  );
  if (!marked.ok) return marked;
  const authorised = marked.value ?? (await reload(deps, context, orderId));
  if (authorised === null) return err({ code: 'ordering.order-not-found' });
  if (authorised.stripePaymentIntentId !== input.paymentIntentId) {
    // Another payment already won this order.
    return (await voidMoney(deps, authorised, input.paymentIntentId)) ? ok('voided') : RETRY;
  }
  if (authorised.status !== 'pending-payment') return ok('already-confirmed');
  // The same cart already paid by another order of the customer while this one waited (a second
  // tab, the bank's check finished in the first): this one is voided, never captured, so the
  // buyer is never charged twice (FE-20261128, Hassan M1). Read before the stock is committed; a
  // read that fails is retried, never captured (fail closed).
  const twin = await paidTwinOf(deps, context, authorised);
  if (twin === undefined) return RETRY;
  if (twin !== null) {
    if (!(await voidMoney(deps, authorised, input.paymentIntentId))) return RETRY;
    const settled = await release(deps, context, authorised, 'superseded', 'voided');
    return settled.ok ? ok('voided') : settled;
  }

  const commitRequest = {
    reservationId: authorised.reservationId,
    checkoutRef: authorised.id,
    lines: authorised.lines.map((line) => ({
      reservationLineId: line.reservationLineId,
      orderLineId: line.id,
    })),
  };
  let committed = await deps.inventory.commitReservation(context, commitRequest);
  for (let attempt = 1; attempt < COMMIT_ATTEMPTS; attempt += 1) {
    if (committed.ok || committed.error.code !== 'conflict.retry') break;
    committed = await deps.inventory.commitReservation(context, commitRequest);
  }
  if (!committed.ok) {
    if (committed.error.code === 'conflict.retry' || committed.error.code === 'access.denied') {
      return RETRY;
    }
    // Insufficient, released for good, unknown or mismatched: the stock cannot be had.
    if (!(await voidMoney(deps, authorised, input.paymentIntentId))) return RETRY;
    const settled = await release(deps, context, authorised, 'stock-unavailable', 'voided');
    return settled.ok ? ok('voided') : settled;
  }

  const captured = await deps.gateway.capture(input.paymentIntentId, `capture-${authorised.id}`);
  if (!captured.ok) {
    if (captured.error.code === 'payment.provider-unavailable') return RETRY;
    // Refused for good (for example the authorisation lapsed): give the stock back.
    for (const line of authorised.lines) {
      await deps.inventory.cancelCommittedLine(context, { orderLineId: line.id });
    }
    const settled = await update(
      deps,
      context,
      orderId,
      (o) => cancelOrder(o, 'payment-failed', 'voided', deps.clock.now()),
      (cancelled) => [orderCancelledEvent(cancelled, deps.clock.now())],
    );
    return settled.ok ? ok('voided') : settled;
  }

  const confirmed = await update(
    deps,
    context,
    orderId,
    (o) => confirmOrder(o, deps.clock.now()),
    // Written with the confirmation, so a paid order always has its event (and only once: a
    // repeat finds the order confirmed and changes nothing).
    (paid) => [
      OrderPaid.record({
        aggregateId: paid.id,
        aggregateVersion: paid.version,
        occurredAt: deps.clock.now(),
        payload: {
          orderId: paid.id,
          sellerOrderIds: paid.sellerOrders.map((sellerOrder) => sellerOrder.id),
          sellerIds: paid.sellerOrders.map((sellerOrder) => sellerOrder.sellerId),
        },
      }),
    ],
    // The buyer's first-order claims and the two flags (dashboards v2), in the confirming unit so
    // that a paid order always has them and two concurrent first payments cannot both be first.
    // Not in the event: reporting reads them through ordering's reporting facade.
    (paid) => deps.orders.claimBuyerFirst(context.market, paid),
  );
  if (!confirmed.ok) {
    // The money is taken and the stock is ordered; the retry finds the order pending and
    // repeats the (idempotent) commit and capture before it confirms.
    return confirmed;
  }
  // The money is taken but the order is no longer pending: never answer 'confirmed' for it.
  // The retry finds it cancelled, tries to void the intent, and fails loudly for an admin.
  if (confirmed.value === null) return RETRY;
  // The cart is cleared of the ordered units; a write that met another one (the buyer changed the
  // cart at that moment) is tried again, so the paid units do not stay in the cart. A unit left
  // there is still never charged twice: a checkout of it is refused as a repeat of this order
  // (FE-20261128-checkout-idempotency-key).
  const units = authorised.lines.map(({ offerId, variantId }) => ({ offerId, variantId }));
  for (let attempt = 0; attempt < CLEAR_ATTEMPTS; attempt += 1) {
    const cleared = await deps.cart.clearOrdered(context, {
      accountId: authorised.accountId,
      units,
    });
    if (cleared.ok || cleared.error.code !== 'conflict.stale') break;
  }
  return ok('confirmed');
}

/** The order {@link paidByAnother} finds, null for none, undefined when it cannot be read. */
async function paidTwinOf(
  deps: OrderingDependencies,
  context: CallContext,
  order: OrderState,
): Promise<OrderState | null | undefined> {
  try {
    const read = await deps.unitOfWork.run<readonly OrderState[], never>(
      context.market,
      async () =>
        ok(
          await deps.orders.findConfirmedSince(
            context.market,
            order.accountId,
            order.createdAt.subtract(SAME_CART_LOOKBACK),
          ),
        ),
      { readOnly: true },
    );
    return read.ok ? paidByAnother(order, read.value) : undefined;
  } catch {
    return undefined;
  }
}

async function reload(
  deps: OrderingDependencies,
  context: CallContext,
  orderId: Id<'Order'>,
): Promise<OrderState | null> {
  const read = await deps.unitOfWork.run<OrderState | null, never>(
    context.market,
    async () => ok(await deps.orders.findById(context.market, orderId)),
    { readOnly: true },
  );
  return read.ok ? read.value : null;
}

/** Releases the stock hold and cancels a pending order. */
async function release(
  deps: OrderingDependencies,
  context: CallContext,
  order: OrderState,
  reason: 'expired' | 'payment-failed' | 'stock-unavailable' | 'superseded',
  paymentState: PaymentState,
): Promise<Result<OrderState | null, PaymentFailure>> {
  // A reservation already gone (expired, superseded) answers not-found: nothing left to release.
  const released = await deps.inventory.releaseReservation(context, {
    reservationId: order.reservationId,
    cause: reason === 'payment-failed' ? 'payment-failed' : 'cancelled',
  });
  // Committed meanwhile: a confirm is in progress, so this cancel must not win.
  if (!released.ok && released.error.code === 'inventory.reservation.committed') return RETRY;
  const settled = await update(
    deps,
    context,
    order.id,
    (o) =>
      cancelOrder(
        o,
        reason,
        paymentState === 'voided' ? 'voided' : o.paymentState,
        deps.clock.now(),
      ),
    // Promotions releases what the order reserved (package T2).
    (cancelled) => [orderCancelledEvent(cancelled, deps.clock.now())],
  );
  if (!settled.ok || settled.value !== null) return settled;
  // Nothing changed: either it was settled meanwhile, or a payment was authorised on it.
  const now = await reload(deps, context, order.id);
  return now !== null && now.status === 'pending-payment' ? RETRY : settled;
}

export type CancelOutcome = 'cancelled' | 'ignored';

/**
 * `cancel-payment`: the Checkout session expired or the payment failed. A pending order is
 * cancelled and its stock hold released (an authorisation still on the card is voided first). An
 * order that is already settled is left alone.
 */
export async function cancelPayment(
  deps: OrderingDependencies,
  context: CallContext,
  input: { readonly orderId: string; readonly cause: 'expired' | 'payment-failed' },
): Promise<Result<CancelOutcome, PaymentFailure>> {
  const orderId = isoId(input?.orderId);
  if (orderId === null || (input.cause !== 'expired' && input.cause !== 'payment-failed')) {
    return err({ code: 'validation.failed' });
  }
  const order = await reload(deps, context, orderId);
  if (order === null) return err({ code: 'ordering.order-not-found' });
  if (order.status !== 'pending-payment') return ok('ignored');
  let paymentState: PaymentState = order.paymentState;
  if (order.paymentState === 'authorised' && order.stripePaymentIntentId !== null) {
    if (!(await voidMoney(deps, order, order.stripePaymentIntentId))) return RETRY;
    paymentState = 'voided';
  } else if (order.stripePaymentIntentId !== null) {
    // A card payment that never authorised (3DS abandoned or failed): stop its PaymentIntent so
    // it cannot be completed after the stock hold is gone. Best effort; Stripe refuses a
    // PaymentIntent that is already cancelled, which is the state we want.
    await voidMoney(deps, order, order.stripePaymentIntentId);
  }
  const settled = await release(deps, context, order, input.cause, paymentState);
  return settled.ok ? ok('cancelled') : settled;
}

/** The idempotency key prefix of the sweep's own cancel of an unfinished PaymentIntent. */
export const SWEEP_CANCEL_KEY = 'sweep-cancel-';

/** What the sweep's expiry did with one order. */
export type ExpireOutcome =
  | CancelOutcome
  /**
   * Left pending: its PaymentIntent holds, is taking or took the money although no payment event
   * reached the order yet. The payment events settle it; the sweep reports it as waiting.
   */
  | 'waiting'
  /**
   * Its Checkout session was paid but the payment event never reached the order (late or lost):
   * the sweep applied the payment Stripe holds, as the event would have (BUG-056).
   */
  | 'paid';

/**
 * Stops the PaymentIntent of an order the sweep is about to expire, only while it has moved no
 * money (BUG-045, ADR-0055). Stripe is asked where the intent stands first: one that holds, is
 * taking or took the money is never cancelled. The cancel has a key of its own (`sweep-cancel-`),
 * not the `void-` key of the payment events: Stripe keeps an answer under a key for 24 hours, so a
 * refusal here must never be replayed to a later real void of the same intent (Ali, finding 3).
 */
async function stopUnpaidIntent(
  deps: OrderingDependencies,
  paymentIntentId: string,
): Promise<'stopped' | 'money-moving' | 'retry'> {
  const state = await deps.gateway.paymentIntentState(paymentIntentId);
  if (!state.ok) return 'retry';
  if (state.value === 'cancelled') return 'stopped';
  if (state.value === 'money-moving') return 'money-moving';
  const cancelled = await deps.gateway.voidAuthorisation(
    paymentIntentId,
    `${SWEEP_CANCEL_KEY}${paymentIntentId}`,
  );
  // Stopped. If the buyer finished the bank step in the instant between the read and this
  // cancel, Stripe cancels the fresh hold too: the money is released, never taken, and the late
  // hold event re-reads the intent as cancelled and does nothing (ADR-0055, Hassan finding 1).
  if (cancelled.ok) return 'stopped';
  // Refused: the intent moved to a state Stripe cannot cancel (it is taking or took the money, or
  // it was cancelled elsewhere). Nothing is expired now; the next run reads it again.
  return cancelled.error.code === 'payment.provider-rejected' ? 'money-moving' : 'retry';
}

/**
 * A hosted order (Stripe Checkout) the sweep is about to expire: its PaymentIntent id reaches the
 * order only with the payment event, so a late `checkout.session.completed` would leave a paid
 * order looking unpaid (BUG-056, ADR-0056). The session is read from Stripe first, and only what Stripe
 * answers now is acted on, as the payment events do:
 * - `expired`: no payment can be made on it any more; the order expires as before;
 * - `complete` with a PaymentIntent that holds or took the money: the payment is applied through
 *   `confirmPayment`, the path of the event itself (stock committed, money captured, or the hold
 *   voided when the amount differs or the stock is gone);
 * - `complete` with a cancelled PaymentIntent: nothing is held; the order expires;
 * - `open` (Stripe keeps it open past its `expires_at` for a moment): the session is expired at
 *   Stripe and the next run reads it again;
 * - anything else (an asynchronous payment still moving, a session of another order or of live
 *   mode, Stripe not reachable): the order is left pending for the next run, never expired.
 */
async function settleFromSession(
  deps: OrderingDependencies,
  context: CallContext,
  order: OrderState,
  sessionId: string,
): Promise<'expire' | Result<ExpireOutcome, PaymentFailure>> {
  const read = await deps.gateway.checkoutSessionState(sessionId);
  if (!read.ok) return RETRY;
  const session = read.value;
  // Not this order's test-mode session: never acted on (the payment events reject it too). It
  // counts as a failure, so the run's warning shows it.
  if (session.livemode || session.orderId !== order.id) return RETRY;
  if (session.status === 'expired') return 'expire';
  if (session.status === 'open') {
    await deps.gateway.expireSession(sessionId);
    return ok('waiting');
  }
  const intent = session.intent;
  if (intent === null) return ok('waiting');
  if (intent.state === 'cancelled') return 'expire';
  if (intent.heldAmount === null || intent.heldAmount <= 0n) return ok('waiting');
  const applied = await confirmPayment(deps, context, {
    orderId: order.id,
    paymentIntentId: intent.id,
    sessionId,
    amount: money(intent.heldAmount, intent.currency.toUpperCase()),
  });
  if (!applied.ok) return applied;
  return ok(applied.value === 'voided' ? 'cancelled' : 'paid');
}

/**
 * The safety sweep's cancel of an order whose payment page expired long ago (package T2): only
 * while no money moved on it. An order with a payment held, or one authorised meanwhile, is left
 * for its payment events (`cancelOrder` refuses an authorised order unless the payment is voided).
 * A PaymentIntent that never authorised (a bank step, 3DS, left unfinished) is cancelled at
 * Stripe first, so it cannot be completed after the stock hold is gone (BUG-045, ADR-0055, which
 * amends T2's "never stops a payment"); one Stripe reports as holding or taking the money is left
 * alone and the order answers `waiting`. Answers whether it cancelled the order.
 */
export async function expireUnpaid(
  deps: OrderingDependencies,
  context: CallContext,
  orderId: Id<'Order'>,
): Promise<Result<ExpireOutcome, PaymentFailure>> {
  const order = await reload(deps, context, orderId);
  if (order === null) return err({ code: 'ordering.order-not-found' });
  if (order.status !== 'pending-payment' || order.paymentState !== 'none') return ok('ignored');
  if (order.stripePaymentIntentId !== null) {
    const stopped = await stopUnpaidIntent(deps, order.stripePaymentIntentId);
    if (stopped === 'retry') return RETRY;
    if (stopped === 'money-moving') return ok('waiting');
  } else if (order.stripeSessionId !== null) {
    const asked = await settleFromSession(deps, context, order, order.stripeSessionId);
    if (asked !== 'expire') return asked;
  }
  const settled = await release(deps, context, order, 'expired', 'none');
  if (!settled.ok) return settled;
  return ok(settled.value === null ? 'ignored' : 'cancelled');
}
