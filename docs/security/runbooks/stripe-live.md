# Runbook: take real money with Stripe (live mode)

Owner of the server steps: Kazem (devops-engineer). Reviewer: Hassan (security-tester). Rules: ADR-0086. Not done anywhere yet.
Nothing here is for the online demo: it stays in test mode.

## Before you start

1. **The owner says so in writing**, for this server. Legal pages are published, real mail works and backups run
   and were restored once.
2. **A new database.** Never one that has seen a test order or a seller account of test mode. The program cannot check this.
3. **The Stripe Dashboard (HP-10):** only named people, two-step sign-in enforced, the lowest role that is enough, refunds
   only for the finance admin. Look at Stripe's team list and security history every three months, and write it down.
4. **Rehearse** steps 1 to 5 below with test keys on another server, with a restricted test key. That a restricted key is enough for
   every call below was not tried yet. If Stripe refuses one, add only the right its answer names.
5. **Decide the open points** of the register that say "before live payments", above all
   FE-20261227-money-check-dispute-principal and FE-20261128-payments-card-real-token-contract-test.

## The restricted key

Make a restricted key in live mode (`rk_live_`), not a full secret key. What the program calls:

| Right | Access | For |
| --- | --- | --- |
| PaymentIntents, Refunds | Write | Card payments and refunds |
| Confirmation tokens, Charges, Disputes, Balance, Balance transactions | Read | Card brand, fees, disputes, the nightly check |
| Connect: accounts, account links, balance settings | Write | The sellers' Stripe accounts |
| PaymentMethods, Payment method configurations | Read | Reading a payment, and the Test button |
| Transfers | Read | The nightly check. Write only when payouts open |

## Turn it on

1. In Stripe, live mode: make the payment method configuration (cards, Apple Pay and Google Pay only) and the two webhook
   endpoints of each Market, platform and Connect, with the same event types as in test mode
   (`scripts/stripe-test/forward-events.mjs`). The Connect endpoint needs `account.application.deauthorized` too, also one that was
   made before 31 December 2026: without it nobody hears that a seller's account was closed. Register the domain for Apple Pay.
2. On the server, for the API, the worker and the buyer site: `STRIPE_MODE=live`, `STRIPE_ACCOUNT_ID`, `STRIPE_SECRET_KEY`,
   `STRIPE_LIVE_PUBLISHABLE_KEY`, `STRIPE_PAYMENT_METHOD_CONFIGURATION`, `STRIPE_WEBHOOK_SECRET`,
   `STRIPE_CONNECT_WEBHOOK_SECRET`. Take `STRIPE_TEST_PUBLISHABLE_KEY` away. Values go into the server's secrets, never into a chat.
3. Start. A wrong combination stops the start and names the variable, never the value.
4. Settings > Connections must say that the Stripe keys can only be set on the server. Select **Test** there: it asks Stripe whose the key
   is. If it does not say that the keys work, take no payment: buyers' money could go to another account.
5. Buy one cheap thing with a real card of the team, let the seller accept it, and refund it. Check the three steps in Stripe.
   The next morning, Money checks must say "agrees".

## Turn it off

- **Stop everything now, also for a leaked key:** cancel the key at Stripe. Checkout then says that payment is not available. Refunds
  wait and go on by themselves with a new key, for 23 hours; then a person must act. The admin panel has no button for this: it could
  not bring a live key back. For a leak go on with [leaked-secret.md](leaked-secret.md) and [payment-fraud.md](payment-fraud.md).
- **A planned stop:** take away only `STRIPE_SECRET_KEY` and `STRIPE_LIVE_PUBLISHABLE_KEY` and restart. Keep `STRIPE_MODE=live`,
  `STRIPE_ACCOUNT_ID` and the webhook secrets: without `STRIPE_MODE` the server is in test mode and refuses the messages about real payments.
- **A new key:** change it on the API and the worker, restart, and cancel the old one when both run.
- **Before the Stripe account changes:** settle every order that waits for its payment. A payment that the new account cannot read blocks
  that buyer's checkout until a person settles the order.
- **Never set a live server back to `test`:** its orders name real payments, and nothing could be refunded.

## Real payouts to sellers are closed

A payout run on a live server sends nothing (`skipped` in its log line) and tries again. The money stays in our Stripe balance, and the seller
panel says that payouts to stores are not open yet. Before `LIVE_SELLER_PAYOUTS_OPEN` may change (own pull request, Hassan's review):

- done on 31 December 2026: the mail about a changed payout account (HP-2) and the seller's "this wasn't me" report. Try both once on the
  live endpoint, with a bank change and a closed test account;
- FE-20261231-payout-account-close-and-replace, FE-20261231-payout-account-closed-check-now, FE-20261231-payout-report-edge-answers and
  FE-20261231-payout-report-warn-before-pause-ends (reviews of HP-2);
- a working ABN register and the monthly check, and Mondapac's own tax status ("Before live payouts in Australia" in
  `docs/modules/commission-payouts/notes.md`);
- the register items whose trigger is "before live payouts", among them FE-20261227-recheck-account-change-before-netting,
  FE-20261227-reconcile-first-call-fenced-check, FE-20261227-pay-out-seller-credit and FE-20261230-owed-money-no-run-pays.
