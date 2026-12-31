# ADR-0086: Live Stripe Mode

**Status:** Accepted, 2026-12-31 (owner decision). The owner said on that day that the independent penetration test
has been passed, that its result is not to be filed here, and asked for the limits that waited for it to be lifted.
**Amends:** ADR-0018 decision 7 (its condition is met), ADR-0080 decisions 5.3 and 9.1 (a server can use live keys, which
only its environment holds; the panel still takes test keys only).
**Relates to:** ADR-0024 decision 6, ADR-0073 decision 6.3, `docs/design/domain/payments.md` 4.11,
`docs/security/runbooks/stripe-live.md`.

## Context
- Until now a live Stripe key stopped the start, and every adapter refused an object with `livemode: true`. Two things
  were waited for: the penetration test and the tax adviser's answers. The answers have been final since 2026-12-26.
- The project files hold no report of the test. What is recorded is the owner's word, not a reading of the findings.
- The design also names conditions of its own for live mode. Two of them are open: the mail that tells a seller's
  owner that the payout account changed (HP-2), and rules for the Stripe Dashboard (HP-10).
- The online demo and every developer computer must go on without real money.

## Decision
1. **The mode is said, never guessed.** `STRIPE_MODE` is `test` (the default) or `live`, for the whole server. `live` starts
   only with `NODE_ENV=production`, `STRIPE_ACCOUNT_ID`, live keys, and no test publishable key. The live publishable key
   has a name of its own (`STRIPE_LIVE_PUBLISHABLE_KEY`), refused in test mode. So neither a copied key nor a copied line changes the mode.
2. **Nothing crosses.** A set of keys of the other mode counts as no keys (`stripeKeysFrom`). A webhook, payment, dispute, transfer
   or balance of the other mode is refused, as live ones were before.
3. **Live keys come from the server's environment only.** On a live server the Connections page saves and restores no
   Stripe key and no webhook secret, and does not take the server's own away: nothing there could bring them back. No stored row
   counts for these services on such a server, against ADR-0080 decision 5.3. To stop at once, cancel the key at Stripe. Live keys in the panel still need a second admin,
   72 hours and KMS (FE-20261227-connections-stripe-live-keys).
4. **Real payouts to sellers stay closed** (`LIVE_SELLER_PAYOUTS_OPEN = false`), at the payout run and again at the call to Stripe.
   HP-2 protects sellers' money from a stolen account, and its mail is not built. Buyers' payments and refunds do not need it. A
   seller's money waits with the platform and is not lost. Opening them is a change of its own with the security review; the
   conditions are in the runbook.
5. **One database, one mode.** A live server starts with a new database. Orders, seller accounts and money rows of
   test mode name objects that live mode does not have, and no row of theirs says its mode.
   The database therefore says it once (`platform.stripe_server_mode`, 2026-12-31): the first start writes the mode, and a database that
   already held orders, seller accounts or Stripe events when the table came is a test one. Every start of the API and both workers
   compares it with `STRIPE_MODE`, and in live mode also the account with `STRIPE_ACCOUNT_ID` and with the account Stripe names for the
   key. A difference refuses the start. So does no answer from Stripe after five tries: taking payments for an unknown account is
   worse than waiting. A live server without a key, or with one that Stripe cancelled, starts and takes no payment.

## Consequences
- With live keys on a production server, buyers can pay with real cards and get refunds. Merging this turns nothing on.
- The keys are as safe as the server's environment. A changed key needs a restart.
- A live server cannot start while Stripe does not answer. One that runs goes on.
- Sellers can be paid only after a further change. Do not open to many sellers long before it: we hold their money meanwhile.
- The database CHECK on `livemode` that the design planned (HY1) was never built, so there is none to remove.

## Alternatives considered
- **Take the mode from the key.** One wrong paste would take real money on a demo.
- **Live keys in the panel now.** One admin account could then move the platform's money to another key's reach.
- **Open payouts too.** Against HP-2, which the security review set as High and the penetration test does not replace.
- **A mode for each Market.** One server has one Stripe account; nothing asks for two modes on it.
