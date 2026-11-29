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
2. The cancel uses the key `void-<paymentIntentId>`, the same key as every other void of that
   intent, so a repeat (two runs at once, a retry) gets Stripe's first answer.
3. A read or a cancel that cannot reach Stripe leaves the order pending and counts as `failed`;
   the next run (15 minutes) tries again. A cancel Stripe refuses means the intent moved on
   between the read and the cancel (the bank step finished meanwhile): nothing is expired, the
   order counts as `waiting`, and the next run reads it again.
4. The intent is stopped before the stock is released, so it can never be completed after the hold
   is gone.
5. Orders with `paymentState` other than `none` are still never touched by the sweep (unchanged).

## Consequences
- No PaymentIntent of an expired order can be completed afterwards; no paid, held or processing
  payment is ever cancelled by the sweep.
- The sweep makes one more Stripe read per expired card order (few orders: the index on
  `(market, status, created_at)` narrows them).
- If the buyer finishes 3DS in the instant between the read and the cancel, Stripe either refuses
  the cancel (handled in decision 3) or cancels a fresh hold: the money is released, never taken,
  and the late `amount_capturable_updated` event finds the order cancelled and voids it (existing
  `confirmPayment` rule).
- Out of scope: the checkout idempotency key (FE-20261128-checkout-idempotency-key), a separate
  decision.
