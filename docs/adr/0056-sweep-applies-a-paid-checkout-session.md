# ADR-0056: The Expiry Sweep Reads a Hosted Order's Checkout Session and Applies a Paid One

**Status:** Obsolete — 2026-11-30 (was Proposed — 2026-11-29). The hosted Checkout page was removed (hold-without-card design, option 1A: PR 1532 closed it for new orders, PR 1547 removed its code), so no order has a Checkout session left to read. The sweep's session branch and `CheckoutGateway.checkoutSessionState` no longer exist, and ADR-0055's consequence "the sweep ... never takes money" applies again without exception. Kept for history; see `docs/design/domain/ordering.md`, "As built, hosted Checkout removed".
**Amends:** ADR-0055 consequence "the sweep ... never takes money", for one case only: a hosted
order whose Checkout session Stripe reports as `complete` with the money held or taken.
**Relates to:** ADR-0055 (BUG-045), package T2 of `docs/modules/promotions/notes.md`,
FE-20261129-ordering-sweep-stuck-payment-reconcile

## Context
On the hosted payment page (Stripe Checkout, `POST /orders/checkout`) the order stores its session
id at checkout, but its PaymentIntent id arrives only with `checkout.session.completed`. ADR-0055's
read of the PaymentIntent before an expiry is therefore skipped for these orders: the sweep
(`expireUnpaid`) cancelled any hosted order still `pending-payment` one hour after its payment
window, without asking Stripe. If that event was late by more than the hour (the webhook endpoint
down, the worker stopped, Stripe retrying), a paid order was cancelled and its stock released; the
late event then voided the hold, so the buyer paid nothing but lost an order they had paid for.

## Decision
1. Before the sweep expires a hosted order (a session id, no PaymentIntent id), it reads the session
   from Stripe (`CheckoutGateway.checkoutSessionState`,
   `GET /v1/checkout/sessions/<id>?expand[]=payment_intent`) and acts only on what Stripe answers:
   - `expired`, or `complete` with a `canceled` PaymentIntent: no money is held; the order expires;
   - `complete` with the PaymentIntent in `requires_capture` (capturable amount) or `succeeded`
     (received amount): the payment is applied through `confirmPayment`, the same path and checks as
     the event (this order's session, amount equal to the order total or the hold is voided, stock
     committed before the capture, capture key `capture-<orderId>`). It counts as `paid` and the job
     logs a warning: payment events are late;
   - `open` (Stripe can keep a session open a moment past `expires_at`): the session is expired at
     Stripe and the order counts as `waiting`; the next run reads it again;
   - `complete` with no PaymentIntent or one in any other state (`processing`, unknown): `waiting`.
2. A session that is live mode, or whose `metadata.order_id` and `client_reference_id` do not both
   name this order, is never acted on, as the payment events reject it: the order stays pending and
   counts as `failed`.
3. A read Stripe does not answer (network, 5xx, 429, a malformed body or a status Stripe adds later)
   leaves the order pending and counts as `failed`; the next run (15 minutes) tries again.

## Consequences
- A hosted order is expired only when Stripe says no money can be held on it. A paid order whose
  event is late is confirmed by the sweep instead of cancelled; the late event then finds it
  confirmed and changes nothing (`already-confirmed`).
- The sweep can now capture money, but only through `confirmPayment`, and only for an amount Stripe
  already holds for this order's own session. The idempotent capture key means the sweep and a
  late event racing on the same order capture once.
- One more Stripe read per expired hosted order (few orders).
- The card path on our own page is unchanged (ADR-0055). If the hosted page is retired for new
  orders (anti-hoarding design, option 1A), this still covers the orders already in flight.
- Not done here: the alert when payment events stop arriving and the reconcile of card orders that
  stay `waiting` (FE-20261129-ordering-sweep-stuck-payment-reconcile, FE-20261127-payments-stripe-failed-event-alert).
