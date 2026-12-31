import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, PendingEvent, Result } from '@mondapac/shared-kernel';
import { isAcceptedCard } from '../domain/card-payment';
import {
  cancelOrder,
  cardDueOf,
  confirmOrder,
  type OrderState,
  type PaymentState,
} from '../domain/order';
import { acceptByOf, acceptTargetOf, acceptanceClockOf } from '../domain/acceptance';
import type { AuthorisedPayment, PaymentFailure } from '../contracts';
import { OutboxWriteRefusedError } from '../../../platform/events/outbox-writer';
import {
  OrderPaid,
  orderCancelledEvent,
  SELLER_ORDER_EVENT_VERSION,
  SellerOrderAccepted,
} from '../domain/events';
import type { OrderingDependencies } from './checkout-flow';
import type { PaymentClaim } from './ports/order.repository';
import { takeCredit } from './credit-payment-flow';
import { acceptanceByStoreHours, type AcceptanceAtPayment } from './store-deadlines-flow';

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
/** The worker looks at an order's payment when nothing settled it this long after the last step. */
export const FINISH_AFTER = Temporal.Duration.from({ minutes: 10 });
/**
 * The try at which an order whose store gives no acceptance deadline is given up (ADR-0064 decision
 * 7): its hold is released and it is cancelled. Below payments' `MAX_ATTEMPTS`; after that only the
 * worker's own tries go on.
 */
export const NO_DEADLINE_ATTEMPTS = 3;
const RETRY: Result<never, PaymentFailure> = err({ code: 'ordering.try-again' });

/**
 * How the seller orders of an order start once paid (seller accept flow): read before any money
 * or stock moves, because the business deadline needs each seller's zone. `unreadable` when the
 * acceptance settings, a zone or a store's hours could not be read: the confirmation is retried
 * (fail closed, never a guessed deadline). The deadline itself is worked out from the confirmation
 * time, in the confirming unit. While the Market's switch is on it follows the stores' own hours.
 */
async function acceptanceAtPayment(
  deps: OrderingDependencies,
  context: CallContext,
  order: OrderState,
  captured: boolean,
): Promise<AcceptanceAtPayment> {
  // The admin's Order acceptance settings; unreadable, the confirmation is retried (no guess).
  const rules = await deps.policy.acceptanceRules(context);
  if (rules === null) return 'unreadable';
  if (rules.storeHoursEnabled) {
    return acceptanceByStoreHours(deps, context, order, rules, captured);
  }
  if (!rules.enabled) return () => ({ kind: 'accepted-at-payment' });
  const zones = new Map<string, string>();
  try {
    for (const seller of order.sellerOrders) {
      if (acceptanceClockOf(seller.deliveryMethod) !== 'business' || zones.has(seller.sellerId)) {
        continue;
      }
      zones.set(seller.sellerId, await deps.sellerZones.zoneOf(context, seller.sellerId));
    }
  } catch {
    return 'unreadable';
  }
  return (paidAt) => {
    const acceptBy = new Map(
      order.sellerOrders.map((seller) => [
        seller.id,
        acceptByOf(rules, seller, paidAt, zones.get(seller.sellerId) ?? 'UTC'),
      ]),
    );
    const acceptTarget = new Map(
      order.sellerOrders.map((seller) => [
        seller.id,
        acceptTargetOf(
          rules,
          seller,
          paidAt,
          zones.get(seller.sellerId) ?? 'UTC',
          acceptBy.get(seller.id) ?? null,
        ),
      ]),
    );
    return { kind: 'awaiting', acceptBy, acceptTarget };
  };
}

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

/**
 * Voids the authorisation. A provider that cannot be reached asks the caller to retry. One that
 * refuses because the intent is cancelled already (a hold that lapsed, a repeat after Stripe forgot
 * the key) holds no money: that is a void too. So is one whose money was all refunded since.
 */
async function voidMoney(
  deps: OrderingDependencies,
  order: OrderState,
  /** Null when store credit pays the whole order: there is nothing to void. */
  paymentIntentId: string | null,
): Promise<boolean> {
  if (paymentIntentId === null) return true;
  const done = await deps.gateway.voidAuthorisation(paymentIntentId, `void-${paymentIntentId}`);
  if (done.ok) return true;
  if (done.error.code !== 'payment.provider-rejected') return false;
  const state = await deps.gateway.paymentIntentState(paymentIntentId);
  return state.ok && (state.value === 'cancelled' || state.value === 'returned');
}

/**
 * Takes the authorised money. `refused`: it was not taken; the caller voids the hold, and that void
 * is what proves that no money can move any more. A capture that did pass, its answer
 * lost, is refused when it is repeated after Stripe forgot the key (a day; the worker repeats an order
 * with credit at any age): so a refusal is believed only when Stripe says where the money stands.
 * Money that went back since is not taken; when only a part did, a person has to settle it first.
 */
async function captureMoney(
  deps: OrderingDependencies,
  order: OrderState,
  /** Null when store credit pays the whole order: the credit was the money. */
  paymentIntentId: string | null,
): Promise<'taken' | 'refused' | 'retry'> {
  if (paymentIntentId === null) return 'taken';
  const captured = await deps.gateway.capture(paymentIntentId, `capture-${order.id}`);
  if (captured.ok) return 'taken';
  if (captured.error.code === 'payment.provider-unavailable') return 'retry';
  const state = await deps.gateway.paymentIntentState(paymentIntentId);
  if (!state.ok || state.value === 'part-returned') return 'retry';
  return state.value === 'taken' ? 'taken' : 'refused';
}

/**
 * `confirm-payment`: the card holds the money (authorised). Stock first, money second:
 * 1. an order that is not pending, or whose amount differs, is voided, never captured;
 * 2. the inventory reservation is committed (the stock is now ordered), once every seller order is
 *    known to get an acceptance deadline ({@link NO_DEADLINE_ATTEMPTS});
 * 3. the store credit held for the order is taken, where it has some;
 * 4. only then is the card's money captured, with a key derived from the order;
 * 5. the order is confirmed and the cart lines are cleared.
 * If the stock cannot be committed the authorisation is voided and the order cancelled; if the
 * credit or the capture is refused the commit is undone line by line too. The cancelled order's own
 * event gives its credit back.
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
    input.paymentIntentId.length > 255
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

  if (order.status === 'confirmed') {
    // A second payment for an order that is already paid: release it, keep the first.
    if (order.stripePaymentIntentId === input.paymentIntentId) return ok('already-confirmed');
    return (await voidMoney(deps, order, input.paymentIntentId)) ? ok('voided') : RETRY;
  }
  const wrongAmount =
    input.amount?.currency !== order.total.currency || input.amount?.amount !== cardDueOf(order);
  // The card is checked again here: the PaymentIntent may hold another card than the token that
  // was checked at checkout (the browser can confirm it with another one). No card: refused.
  const cardRefused = !isAcceptedCard(input.card?.methodType ?? '', input.card?.brand ?? null);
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
  const marked = await update(
    deps,
    context,
    orderId,
    (o) =>
      o.status === 'pending-payment' &&
      o.paymentState === 'none' &&
      (o.stripePaymentIntentId === null || o.stripePaymentIntentId === input.paymentIntentId)
        ? { ...o, paymentState: 'authorised', stripePaymentIntentId: input.paymentIntentId }
        : null,
    undefined,
    async (o) => {
      // Stripe stops repeating an event some time: the worker finishes what stopped half way.
      const at = deps.clock.now().add(FINISH_AFTER);
      await deps.orders.schedulePaymentFinish(context.market, o.id, at);
      return o;
    },
  );
  if (!marked.ok) return marked;
  const authorised = marked.value ?? (await reload(deps, context, orderId));
  if (authorised === null) return err({ code: 'ordering.order-not-found' });
  if (authorised.stripePaymentIntentId !== input.paymentIntentId) {
    // Another payment already won this order.
    return (await voidMoney(deps, authorised, input.paymentIntentId)) ? ok('voided') : RETRY;
  }
  if (authorised.status !== 'pending-payment') return ok('already-confirmed');
  return completePayment(deps, context, authorised, input);
}

/**
 * `confirm-credit-order`: the payment of an order store credit covers in full (marketing 3.1c). The
 * credit is held and checkout marked the order authorised, so the steps of {@link confirmPayment}
 * run without a card. An order that is not such an order any more is left alone.
 */
export async function confirmCreditOrder(
  deps: OrderingDependencies,
  context: CallContext,
  input: { readonly orderId: string; readonly attempt: number },
): Promise<Result<ConfirmOutcome, PaymentFailure>> {
  const orderId = isoId(input?.orderId);
  if (orderId === null) return err({ code: 'validation.failed' });
  const order = await reload(deps, context, orderId);
  if (order === null) return err({ code: 'ordering.order-not-found' });
  if (order.status === 'confirmed') return ok('already-confirmed');
  if (order.status === 'cancelled') return ok('voided');
  if (order.paymentState !== 'authorised') return RETRY;
  return completePayment(deps, context, order, {
    paymentIntentId: null,
    captured: false,
    attempt: input.attempt,
  });
}

/** How the money of an authorised order is held: by a PaymentIntent, or null by store credit alone. */
export interface HeldPayment extends Pick<AuthorisedPayment, 'captured' | 'attempt'> {
  readonly paymentIntentId: string | null;
}

/**
 * The steps of {@link confirmPayment} once the order is marked authorised by this PaymentIntent, or by
 * its credit alone. Every step has a key of the order, so the worker runs them again for an order that
 * stopped half way (`ordering.finish-credit-orders`).
 */
export async function completePayment(
  deps: OrderingDependencies,
  context: CallContext,
  authorised: OrderState,
  input: HeldPayment,
): Promise<Result<ConfirmOutcome, PaymentFailure>> {
  const orderId = authorised.id;
  // Never confirmed without its card while the card owes anything.
  if (input.paymentIntentId === null && cardDueOf(authorised) !== 0n) return RETRY;
  // Money taken by an earlier try that stopped half way pays for the order only while it is still
  // here: an admin may have refunded it in Stripe since, days before the event is run again
  // (accounting 1.5). All of it back: the order ends, unpaid. A part of it, or a dispute: never
  // confirmed; it is tried again until the bank has decided or a person has settled the rest.
  if (input.captured && input.paymentIntentId !== null) {
    const money = await deps.gateway.paymentIntentState(input.paymentIntentId);
    if (!money.ok) return RETRY;
    if (money.value === 'returned') {
      const settled = await release(
        deps,
        context,
        authorised,
        'payment-failed',
        'voided',
        'give-back',
      );
      if (!settled.ok) return settled;
      // Confirmed by another run meanwhile: never answer that this payment was let go.
      if (settled.value === null) {
        const now = await reload(deps, context, orderId);
        if (now === null || now.status === 'confirmed') return RETRY;
      }
      return ok('voided');
    }
    if (money.value !== 'taken') return RETRY;
  }
  // The same cart already paid by another order of the customer while this one waited (a second
  // tab, the bank's check finished in the first): this one is voided, never captured, so the
  // buyer is never charged twice (FE-20261128, Hassan M1). Two payments of one cart that arrive at
  // the same moment would both find nothing here, so the first one claims the cart and the other
  // waits until that one is confirmed or let go. Before the stock is committed; a claim that fails
  // is retried, never captured (fail closed).
  const claim = await claimPayment(deps, context, authorised);
  if (claim.kind === 'wait') return RETRY;
  if (claim.kind === 'paid') {
    if (!(await voidMoney(deps, authorised, input.paymentIntentId))) return RETRY;
    const settled = await release(deps, context, authorised, 'superseded', 'voided', 'give-back');
    return settled.ok ? ok('voided') : settled;
  }

  // Before any stock or money moves: a zone or a store's hours that cannot be read retry the whole
  // confirmation. A store that gives no deadline is asked a few times more, then the hold is let go:
  // an earlier try may have committed the stock already (its capture had no answer), so it is given
  // back as for a refused capture. Voided first: a capture that did pass refuses the void, and the
  // next try then sees the money taken.
  const acceptance = await acceptanceAtPayment(deps, context, authorised, input.captured === true);
  if (acceptance === 'unreadable') return RETRY;
  if (acceptance === 'no-deadline') {
    if (!(input.attempt >= NO_DEADLINE_ATTEMPTS)) return RETRY;
    if (!(await voidMoney(deps, authorised, input.paymentIntentId))) return RETRY;
    const settled = await release(
      deps,
      context,
      authorised,
      'stock-unavailable',
      'voided',
      'give-back',
    );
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
    const settled = await release(
      deps,
      context,
      authorised,
      'stock-unavailable',
      'voided',
      'give-back',
    );
    return settled.ok ? ok('voided') : settled;
  }

  // The credit before the card: a hold can have expired, a card that holds the money rarely refuses.
  const credit = await takeCredit(deps, context, authorised);
  if (credit === 'retry') return RETRY;
  if (credit === 'refused' && !(await voidMoney(deps, authorised, input.paymentIntentId))) {
    return RETRY;
  }
  let captured: 'taken' | 'refused' | 'retry' = 'taken';
  if (credit === 'refused') captured = 'refused';
  else if (input.captured !== true) {
    captured = await captureMoney(deps, authorised, input.paymentIntentId);
  }
  if (captured === 'retry') return RETRY;
  if (captured === 'refused') {
    // Refused for good (for example the authorisation lapsed): give the stock back. Voided first, so
    // that a hold that is still live is let go before any stock returns.
    if (credit !== 'refused' && !(await voidMoney(deps, authorised, input.paymentIntentId))) {
      return RETRY;
    }
    if (!(await giveBackCommitted(deps, context, authorised))) return RETRY;
    const settled = await update(
      deps,
      context,
      orderId,
      (o) => cancelOrder(o, 'payment-failed', 'voided', deps.clock.now()),
      (cancelled) => [orderCancelledEvent(cancelled, deps.clock.now())],
    );
    return settled.ok ? ok('voided') : settled;
  }

  // Asked once more right before the order counts as paid: the steps above take a while, and a refund
  // made in Stripe meanwhile must not leave a paid order without its money.
  if (input.captured && input.paymentIntentId !== null) {
    const still = await deps.gateway.paymentIntentState(input.paymentIntentId);
    if (!still.ok || still.value !== 'taken') return RETRY;
  }

  const confirmed = await update(
    deps,
    context,
    orderId,
    (o) => {
      const paidAt = deps.clock.now();
      return confirmOrder(o, paidAt, acceptance(paidAt));
    },
    // Written with the confirmation, so a paid order always has its event (and only once: a
    // repeat finds the order confirmed and changes nothing). One process (owner decision of 30
    // Nov 2026): where the Market accepts automatically (the acceptance step off), each seller
    // order accepted at payment also gets the `seller-order-accepted` event a seller's Accept
    // writes, so the rest of the flow (the scheduled courier booked by
    // `ordering.book-accepted-carrier-delivery`) runs on the same path.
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
      ...paid.sellerOrders.flatMap((sellerOrder) =>
        sellerOrder.acceptedAt === null
          ? []
          : [
              SellerOrderAccepted.record({
                aggregateId: sellerOrder.id,
                aggregateVersion: SELLER_ORDER_EVENT_VERSION.accepted,
                occurredAt: sellerOrder.acceptedAt,
                payload: {
                  orderId: paid.id,
                  sellerOrderId: sellerOrder.id,
                  sellerId: sellerOrder.sellerId,
                },
              }),
            ],
      ),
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

/** Claims the cart for this order's payment, in a unit of its own; `wait` when it cannot be asked. */
async function claimPayment(
  deps: OrderingDependencies,
  context: CallContext,
  order: OrderState,
): Promise<PaymentClaim> {
  try {
    const claimed = await deps.unitOfWork.run<PaymentClaim, never>(context.market, async () =>
      ok(await deps.orders.claimPayment(context.market, order, deps.clock.now())),
    );
    return claimed.ok ? claimed.value : { kind: 'wait' };
  } catch {
    return { kind: 'wait' };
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

/**
 * Gives the committed stock of an order back, line by line. False when a line could not be given
 * back now: the order then stays as it is and the caller asks for a retry, because nothing looks at
 * the stock of a cancelled unpaid order again. A line given back before answers the same again.
 */
async function giveBackCommitted(
  deps: OrderingDependencies,
  context: CallContext,
  order: OrderState,
): Promise<boolean> {
  let all = true;
  for (const line of order.lines) {
    const given = await deps.inventory.cancelCommittedLine(context, { orderLineId: line.id });
    // Never committed, or shipped: there is nothing to give back.
    all &&=
      given.ok ||
      given.error.code === 'inventory.line.not-found' ||
      given.error.code === 'inventory.line.final';
  }
  return all;
}

/**
 * Releases the stock hold and cancels a pending order. `whenCommitted`: stock already committed
 * means a confirm is in progress and asks for a retry; `give-back` only once the one payment that can
 * confirm the order is voided or its money went back. A confirm still running then has its capture
 * refused, or (money taken before) asks where the money is right before it confirms.
 */
async function release(
  deps: OrderingDependencies,
  context: CallContext,
  order: OrderState,
  reason: 'expired' | 'payment-failed' | 'stock-unavailable' | 'superseded',
  paymentState: PaymentState,
  whenCommitted: 'retry' | 'give-back' = 'retry',
): Promise<Result<OrderState | null, PaymentFailure>> {
  // A reservation already gone (expired, superseded) answers not-found: nothing left to release.
  const released = await deps.inventory.releaseReservation(context, {
    reservationId: order.reservationId,
    cause: reason === 'payment-failed' ? 'payment-failed' : 'cancelled',
  });
  // Locked by another unit, which may be committing it: how it ends is not known yet.
  if (!released.ok && released.error.code === 'conflict.retry') return RETRY;
  // Committed meanwhile: a confirm is in progress, so this cancel must not win.
  if (!released.ok && released.error.code === 'inventory.reservation.committed') {
    if (whenCommitted === 'retry') return RETRY;
    if (!(await giveBackCommitted(deps, context, order))) return RETRY;
  }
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
 * `cancel-payment`: the card payment failed for good (or, cause `expired`, its window ended). A
 * pending order is cancelled and its stock hold released (an authorisation still on the card is voided first). An
 * order that is already settled is left alone. Once the authorisation is voided, stock that the
 * confirmation had committed is given back too: a confirmation that stopped between its own void and
 * the return of the stock ends here, at the provider's canceled event.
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
  const settled = await release(
    deps,
    context,
    order,
    input.cause,
    paymentState,
    paymentState === 'voided' ? 'give-back' : 'retry',
  );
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
  | 'waiting';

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
  if (state.value !== 'unpaid') return 'money-moving';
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
 * The safety sweep's cancel of an order whose payment window ended long ago (package T2): only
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
  }
  const settled = await release(deps, context, order, 'expired', 'none');
  if (!settled.ok) return settled;
  return ok(settled.value === null ? 'ignored' : 'cancelled');
}
