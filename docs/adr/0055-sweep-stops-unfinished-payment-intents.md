# ADR-0055: The Expiry Sweep Stops an Unfinished PaymentIntent Before It Expires the Order

**Status:** Accepted — 2026-11-29 (bug fix BUG-045, ordered by the owner with «شروع کن»; rated P0
by Ali (cto)). Reviewers: Hassan (security-tester), Ali (cto), Sajad (qa-engineer).
**Amends:** package T2 of `docs/modules/promotions/notes.md` ("Safety sweep", pass 1: "never voiding
or stopping a payment") for one case only: a PaymentIntent that has moved no money.
**Relates to:** BUG-040 and BUG-041 (card payment on the storefront's own page), ADR-0006
(events and outbox), ADR-0007 (money)

## Context
The card payment on the storefront's own page (`POST /orders/pay`) links its PaymentIntent to the
order at checkout. When the bank asks for an authentication step (3DS) and the buyer never finishes
it, the PaymentIntent stays in `requires_action` and Stripe sends no event. The safety sweep
`ordering.settle-stale-redemptions` then expires the order one hour after its payment window
(`expireUnpaid`): stock released, `OrderCancelled` emitted. T2 chose that the sweep "never voids or
stops a payment", so the PaymentIntent was left open. The ops retest found such intents stuck in
`requires_action`; the buyer could still finish the bank step later and put a hold on the card for
an order that no longer exists (it is voided only when that late event arrives).

T2's rule protected one thing: the sweep must never cancel money that is held or taken, because the
payment events own those orders. That reason does not cover an intent that holds nothing.

## Decision
1. Before `expireUnpaid` cancels an order that names a PaymentIntent, it reads the intent from Stripe
   (`CheckoutGateway.paymentIntentState`, `GET /v1/payment_intents/<id>`), narrowed to three states:
   - `unpaid` (`requires_payment_method`, `requires_confirmation`, `requires_action`): the intent is
     cancelled at Stripe, then the order is expired;
   - `cancelled` (`canceled`): the order is expired, with no second cancel;
   - `money-moving` (`requires_capture`, `processing`, `succeeded`, and any state Stripe adds
     later): nothing is cancelled and the order stays pending for its payment events; the sweep
     counts it as `waiting`, so the job logs a warning.
2. The cancel uses a key of its own, `sweep-cancel-<paymentIntentId>`, so two runs at once or a retry
   get Stripe's first answer. It is not the `void-<paymentIntentId>` key of the payment events:
   Stripe keeps an answer under a key for 24 hours, and a refusal of the sweep's cancel must never be
   replayed to a later real void of the same intent (Ali, review finding 3).
3. A read or a cancel that cannot reach Stripe leaves the order pending and counts as `failed`;
   the next run (15 minutes) tries again. A cancel Stripe refuses means the intent moved on
   between the read and the cancel to a state Stripe cannot cancel (it is taking or took the money,
   or it was cancelled elsewhere): nothing is expired, the order counts as `waiting`, and the next
   run reads it again.
4. The intent is stopped before the stock is released, so it can never be completed after the hold
   is gone.
5. Orders with `paymentState` other than `none` are still never touched by the sweep (unchanged).

## Consequences
- No PaymentIntent of an expired order can be completed afterwards. The sweep never cancels an
  intent it read as holding, taking or having taken the money, and never takes money (see the
  race below for a hold that appears after the read).
- The sweep makes one more Stripe read per expired card order (few orders: the index on
  `(market, status, created_at)` narrows them).
- The read and the cancel are two calls, and Stripe can cancel a `requires_capture` intent. If the
  buyer finishes 3DS in the instant between them, the sweep's cancel succeeds and voids that fresh
  hold: the money is released, never taken, and the order expires. The late
  `amount_capturable_updated` event re-reads the intent as `canceled` and does nothing. So the sweep
  never takes or keeps money for an expired order, but in this race it can release a hold it did not
  read (Hassan, review finding 1). The buyer sees the order as expired and can order again.
- A refused cancel stays under the sweep's key for 24 hours: should the intent then fall back to an
  unpaid state, the order waits up to a day before the sweep can stop it (fails safe: nothing is
  cancelled or taken; Hassan, finding 2).
- An order whose intent holds or took the money but whose payment event was lost, or whose intent
  Stripe never finds (a rotated key, a 404), stays pending and is reported every run as `waiting` or
  `failed`. Alerting and a reconcile from Stripe are recorded as
  FE-20261129-ordering-sweep-stuck-payment-reconcile (with FE-20261127-payments-stripe-failed-event-alert).
  Built on 2026-12-31: `docs/design/domain/payments.md` 4.15.
- Out of scope: the checkout idempotency key (FE-20261128-checkout-idempotency-key), a separate
  decision.
