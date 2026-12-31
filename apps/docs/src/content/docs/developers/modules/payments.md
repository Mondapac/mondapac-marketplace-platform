---
title: payments
description: "The only module that talks to Stripe: card payments, transfers to stores, fees and disputes."
reviewed: 2026-12-31
covers:
  - module:payments
sources:
  - apps/api/src/modules/payments/contracts/payments.facade.ts
  - apps/api/src/modules/payments/domain/transfer.ts
  - apps/api/src/modules/payments/domain/connected-account.ts
---

`payments` is the wall between us and Stripe. No other module knows an endpoint of Stripe or a Stripe word. A server uses Stripe in **test mode** unless `STRIPE_MODE=live` is set on it. Anything of the other mode is refused.

We never see a card number. The card fields on the checkout page belong to Stripe.

## Main ideas

- <i class="i-inbox"></i> **Stripe event.** Stripe tells us that something happened. We check the signature, keep the id and the type, and answer. The worker then asks Stripe for the present state and acts on that. An event is waiting, done, failed or refused.
- <i class="i-store"></i> **Connected account.** The account of a store at Stripe: not started, pending, enabled, restricted or rejected.
- <i class="i-wallet"></i> **Transfer.** Money from Mondapac to a store's account.
- <i class="i-receipt"></i> **Fee.** What Stripe kept, read from its books: on a payment, on a dispute, or as a bill of its own that names no order.
- <i class="i-alert-triangle"></i> **Dispute.** The buyer's bank asks for the money back.

## What talks to it

- Stripe calls [one endpoint](/api/reference/payments/site/) for each Market.
- `ordering` starts and refunds payments. `commission-payouts` asks for transfers.
- The [seller panel](/api/reference/payments/seller/) opens the store's page at Stripe. The [admin panel](/api/reference/payments/admin/) shows accounts and events.

## Work in the background

A job applies waiting events every few seconds. Another asks Stripe about orders whose event never came. Others look up fees, find the end of transfers that gave no clear answer, and compare the payout times at Stripe with ours.

## Example

The buyer pays. The browser says "done", but the order is not paid yet: a browser is not a proof. Stripe sends its event, the worker reads the payment from Stripe, sees the right amount and currency, and only then `ordering` marks the order as paid. If the event comes twice, the second one is known and does nothing.

## When you change it

- The security tester reviews every change here.
- Send an idempotency key with every call that moves money, and keep it before you call.
- "No answer" is not "it failed". Look the call up at Stripe before you try again.
- Never save the body of an event or of an answer.
- Try it with Stripe's test mode before you say it works. See [Tests](/developers/quality/tests/).

## If something goes wrong

| You see | Look at |
| --- | --- |
| Events answer with an error | The webhook secret of this Market does not match the one at Stripe |
| Nothing happens after a payment on your computer | Stripe cannot reach your computer. See "Try a card payment" on [Tests](/developers/quality/tests/) |
| An event failed | **Accounting › Stripe events**: open it, read the reason, run it again |
