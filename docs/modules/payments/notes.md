# payments: implementation notes

## Saved filters (super list phase 4, PR10)

The admin Seller accounts list (`admin.payments.connected-accounts`, key
`payments.connected-account.view`) has saved filters through `lists`
(`application/saved-filters/list-definitions.ts`), in the admin panel since accounting PR 0.1. The
status tab is saved as `view`, the date as the preset `created`; search text is never saved. Sharing
one needs the new unprotected key `payments.saved-filter.share`; no role is seeded with it. See
docs/modules/lists/notes.md.

## Stripe fees (net revenue PR 1.3)

What Stripe took on a captured card payment and on a dispute is stored in `payments.fee_charges`,
one immutable row per balance transaction (design 4.10; kinds `payment-processing`, `dispute`).

- **Path.** `ordering.order-paid.v1` -> `payments.enqueue-fee-read` -> `payments.fee_reads` ->
  `payments.read-fees` (30 s, 25 reads a run, the run ends at the first answer Stripe does not
  give) -> `fee_charges` + `payments.fee-charged.v1`. Nothing is read on the checkout path. A
  dispute's fee is stored in the unit of the dispute event that shows the withdrawal; when that fee
  cannot be understood the dispute is still recorded and the worker tries the fee again.
- **States.** `pending` is retried after 1 minute, doubling to 6 hours, for as long as Stripe has no
  answer or no balance transaction. Our own key refused (401, 403) counts as no answer, for every
  Stripe read of a payment or a dispute. A dispute that was `read` goes back to `pending` when a later
  fee on it is not understood. A definite refusal (not found, another order or Market, live
  mode, a fee whose lines do not add up) is `failed` after 12 attempts and logged as an error
  `payments.read-fees.failed`. Nothing tries a `failed` row again: fix the cause, then set the row
  to `pending` by hand.
- **No card, no fee.** An order store credit paid in full has no PaymentIntent and nothing to read: its
  row is `read` at once, without a reference (marketing 3.1c).
- **Never guessed.** The amount and the tax are Stripe's own numbers; `tax` is null when Stripe
  lists none. The currency is the Stripe balance's and can differ from the order's: the reader of
  the facade decides what to do then.
- **History.** `payments.backfill-fees` (5 min) pages `ordering.capturedPayments` into the queue, 200
  orders a run, then repeats the last days once a day in case an event was missed. That daily pass
  walks all orders of the Market by id; when it grows slow, start it at an id built from the time of
  the window (ids are UUIDv7; check the sample data first).
- **For reporting.** `PAYMENTS_REPORTING_FACADE.orderFeeFacts` answers `read` only when the payment
  and every withdrawn dispute were read; a fee of zero is `read` with no charge and **no event**, so
  a consumer that waits for the event alone would wait for ever: its nightly check must ask.
  `orderDisputeFacts.ofOrderPayment` is false when the dispute is of another PaymentIntent.
- **Stripe's own bills** (Connect fees, the fee for countering a dispute, Smart Disputes) name no order. They
  are in `payments.account_fees`, written by `payments.read-account-fees` (12 h; `application/account-fee-flow.ts`),
  and shown beside net revenue, never in it. Log line `payments.read-account-fees.stopped`: the list was not read
  to its end and the next run starts again from the same place; `unreadable` needs a developer.
- A dispute event that Stripe cannot be read for ends `failed` after 12 tries and raises the alert of an
  event not applied. Net revenue misses that dispute until an admin runs the event again.

## Whether two shops share a bank account (marketing plan PR 3.5, 2026-12-25)

`PAYMENTS_ACCOUNT_MATCH_FACADE.samePayoutAccount` (use case `payments.same-payout-account`, rule
`system`) answers `same`, `different` or `unknown` for marketing's shop referral. It reads both
connected accounts from Stripe at that moment and compares the `fingerprint` of their external
accounts; one shared account is `same`. No fingerprint is stored, logged or returned. A shop without
a connected account, an account Stripe refuses or a list that is not complete or holds a debit card is `unknown`, never
`different`. Stripe not answering is `payments.unavailable`, and the caller asks again later.

`payoutAccountChange` (use case `payments.payout-account-change`, rule `system`; PR 3.6) says yes or no to
two questions about one shop, from the stored history: did it change its account after a moment, and does
the waiting time after a change still run. The first account a shop connects is no change.

## One-time permit above the transfer limit (accounting 0.4, 2026-12-26)

Design 4.7. `payments.transfer_permits` is append-only (trigger, for every role; the application role
holds SELECT and INSERT). `instructTransfer` reads the newest permit of the key only when the amount is
above `maxTransferAmount`, and compares the live bank account with the one in the permit.
`PAYMENTS_TRANSFER_PERMIT_FACADE` also answers when a seller last changed the payout account
(`payments.last-payout-account-change`, permission `payments.connected-account.view`). Only
commission-payouts imports it (`test/payments-transfer-permit-importers.spec.ts`).

## The page Stripe events (accounting 1.5, 2026-12-27)

Rules: docs/design/domain/payments.md 4.14. Tables: `payments.stripe_events` (`attempts_base`) and the append-only
`payments.stripe_event_reruns` (one row per failed round run again).

- Routes (`payments/admin/stripe-events`): the list (super list), `export`, `:eventId` and `POST :eventId/rerun`
  (protected key, two-step code, audited).
- **Release: the API and every worker before the panel.** A worker from before this release gives an event that was run
  again up at once. That costs a round and changes no money.
- **Release:** neither key is in a role. Give `payments.stripe-event.view` to the people who watch the money, also because
  the dashboard's queue of Stripe events now needs it (it was `payments.customer-payment.view`), and `.rerun` to the few
  who correct payments.
- **A paid order that cannot be finished** ends `failed` on every run. Give all of the money back in the Stripe
  Dashboard, then run the event again: the order is cancelled. A part given back, or a dispute, keeps it waiting.

## Where the Stripe keys come from (Connections PR 7, 2026-12-27)

The gateways of payments and ordering take a function, not a key, and ask it at each call: the Connections page of the admin
panel first, else the server's environment (ADR-0080 decision 9, `platform/stripe/stripe-keys.ts`). The webhook signature goes
through `CONNECTIONS.signedWith`, so for 24 hours after a change the secret before it counts too. A Market without a secret, or
whose keys are not read yet after a start, answers 503 and Stripe sends the event again. The panel holds test keys only; live keys come from the environment (below).

Adding a key back continues waiting refunds by itself, for 23 hours after each was asked (`RETRY_WINDOW`). After that the refund
needs a person. A 403 on a seller's account stays a refusal: it can mean that the account left the platform.

## Check now and Remind seller (accounting PR 2.2, 2026-12-27)

Two admin routes on one seller's account, both with `payments.connected-account.view` and
`payments.connected-account.follow-up`, platform admins only, never in a Login-as-Seller session.

- **`POST payments/admin/connected-accounts/:sellerId/check`** reads the account at Stripe, outside the unit of work, and stores it
  as a webhook would (`application/store-account-read.ts` serves both). A read under 30 seconds old, or a newer one that was stored
  meanwhile, is answered as `recent` and writes nothing. A bank change it finds is recorded with `detected_by = live-check`
  and starts the waiting time. The answer of Stripe must name the same account, Market and seller. `bankCompared: false`:
  the read has no bank account to compare, or the hash key is missing (which also raises the usual alert); null for `recent`.
  **Known:** a webhook that arrives after the check found the same change records it again with a new waiting time, and a late
  first `external_account.created` counts as `added`. Both only make money wait longer (FE-20261227-late-account-webhook-after-check).
- **`POST .../remind`** stores one row in `payments.payout_account_reminders` and publishes
  `payments.payout-account-reminder-requested.v1` (ids only) in the same unit. Notifications sends the mail. One reminder per
  seller and day of the Market, by a unique key. A seller without an account can be reminded too. Only an approved
  seller with something to finish gets one (`domain/account-follow-up.ts`). The state is read when the admin asks, not again when the
  mail goes out: a seller who finishes in between can still get it (accepted).
- **Limits per hour:** 60 checks an admin and 20 a seller; 30 reminders an admin and 20 a seller. Limits that cannot be read refuse.
- **`PAYMENTS_ACCOUNT_FOLLOW_UP_FACADE`** answers the state per seller for the Held money list, at most 100 ids a call.

## Who has a payout account, for sellers (lawyer's answer 8, 2026-12-30)

`PAYMENTS_ACCOUNT_FOLLOW_UP_FACADE.accountStandings` answers the system actor, at most 100 ids a call: `present`, `checking` or `missing`
(`domain/account-follow-up.ts`). Stored state only. Sellers follows up who has none: docs/modules/sellers/notes.md, "Sellers without a payout account".

## Live mode (ADR-0086, 2026-12-31)

- `STRIPE_MODE=live` makes a production server take real money. Everything that Stripe sends or answers must be of the server's mode:
  adapters compare `livemode` with their key (`isLiveStripeKey`), application code with `deps.liveMode`.
- A set of keys of the other mode counts as no keys (`stripeKeysFrom`), so a new adapter gets the check by reading its key there.
- **No transfer to a seller is created in live mode** (`LIVE_SELLER_PAYOUTS_OPEN`): the mail about a changed payout account is
  built (below), opening them is a change of its own with the security review. The payout run stops before it, and the gateway refuses once more.
- The nightly check answers `live-mode` when an object of the other mode comes back.
- Turning it on, the rights of the key and going back: [stripe-live.md](../../security/runbooks/stripe-live.md).

## A changed payout account and "this wasn't me" (HP-2, 2026-12-31)

Rules: docs/design/domain/payments.md 4.16. Where the code is:

- `application/payout-change-news.ts` is the one place that follows a stored change (audit line and event). A new way to store a change calls it.
- `application/account-report-flow.ts` holds report, withdraw and settle. `governingReport` (domain) picks the report that speaks for a change.
- Seller routes `POST payments/seller/payout-account/changes/:id/report` and `.../withdraw`; admin routes under
  `payments/admin/connected-accounts/:sellerId/changes/:changeId/`.
- The Connect endpoint at Stripe must send `account.application.deauthorized`. `scripts/stripe-test/forward-events.mjs` has the full list.
- **Release:** migration, then the workers, then the API, then both panels. A worker of the old version does not know the kind `closed`.
