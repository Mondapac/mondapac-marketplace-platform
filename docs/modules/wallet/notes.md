# wallet: customer wallet, package 1 (ledger core)

Speed mode (CLAUDE.md): no G1/G2 or design document. This note only points to the owner's
decisions and records what the code does. The source of the decisions is the hand-off
`customer-wallet-package1.md` in the Project (outside the repo) and the Persian design
`wallet-design-fa.html` (sections 4, 5, 6). Owner approved the build on 2026-10-25.

## Owner decisions (binding)

- Option A only: store credit issued by the platform. No card top-up, no bank withdrawal, no
  P2P, no Stripe call in this module. A schema test refuses card or bank vocabulary in any column.
- A refund goes to the original source by default; credit is optional (package 4, not now).
- Promo credit expires after 12 months; refund credit never expires. Both are Market config
  (`wallet.promoExpiryMonths`); refund lots have no expiry.
- Promo cost is always borne by the platform (`promo_expense`); the seller's commission and
  ledger are unchanged. Cashback is promo credit (later package).
- Wallet balance cap per customer: 500.00 in the Market currency, from Market config
  `wallet.balanceCapMinor` (AU 50000), never hardcoded. A grant over the cap is refused
  (`wallet.cap-exceeded`); held credit counts toward the cap.
- Admin caps (package 2): 50.00 per issue and 500.00 per admin per day without a second approval
  (`wallet.adminIssueCapMinor`, `wallet.adminDailyCapMinor`; package 2a below).

## The switch is runtime, not config (scope change 2026-10-25)

There is no `wallet.enabled` in `config/markets/*.json`. The state of the wallet in a Market is
the row of `wallet.market_settings` (no row = `off`), set by an admin:

| state                           | grants and new holds | capture           | release and hold expiry | promo expiry job | customer reads    |
| ------------------------------- | -------------------- | ----------------- | ----------------------- | ---------------- | ----------------- |
| `off` (default; never launched) | `wallet.disabled`    | `wallet.disabled` | `wallet.disabled`       | does not run     | `wallet.disabled` |
| `active`                        | allowed              | allowed           | allowed                 | runs             | allowed           |
| `paused` (wind-down)            | `wallet.paused`      | allowed           | allowed                 | runs             | allowed           |
| `frozen` (emergency)            | `wallet.frozen`      | `wallet.frozen`   | allowed                 | runs             | allowed           |

Hard rules, each with tests:

1. No state change deletes or zeroes a balance or a lot. The switch only decides which operations
   may start; no wallet table has a DELETE grant and a trigger refuses DELETE and TRUNCATE.
2. A hold already placed is always settled: release and expiry work in every state but `off`;
   capture works in `active` and `paused`.
3. The worker job `wallet.expire-credit` (holds past `expires_at`, promo lots past `expires_at`)
   runs in every state except `off`.
4. Going back to `off` is refused once any journal exists for the Market
   (`wallet.cannot-turn-off-with-history`, also enforced by a trigger); use `paused`.

Admin endpoints (no UI in this package; the toggle page comes in package 2):

- `GET /wallet/admin/settings` needs `wallet.settings.view`.
- `PUT /wallet/admin/settings` body `{status, reasonCode}`, needs `wallet.settings.manage`
  (protected key) and a fresh admin step-up proof for `wallet.settings.change` (issue #491, see
  below). `reasonCode` is required for `paused` and `frozen` and refused for `off` and
  `active`; it is one of a closed list (`wind-down`, `security-incident`, `fraud-suspected`,
  `legal-hold`, `maintenance`, `owner-decision`) because audit fields hold no free text. The call
  is refused in an acting-as session, writes one audit row with before and after, and is
  idempotent (the same state again writes nothing). Both keys are protected (Platform
  Administrator only), so no default role changes in this package.

Admin step-up (issue #491, closes M3): `wallet.settings.change` is registered as an admin
step-up action (`contracts/step-up.ts`, `audience: 'admin'`, locked). The PUT carries
`@RequiresStepUp('wallet.settings.change')` (a read-only check before the body is read). The
proof is single use (Hassan L1, L2): `setStatus` spends it through the platform port
`STEP_UP_CONSUMER` inside the same unit that saves the switch, right before the save, so one
verified code moves the switch once. No fresh proof left at that moment means the unit commits
nothing. A refused change (bad body, `wallet.cannot-turn-off-with-history`) and a no-op (the
same state) spend no proof. Without a proof the answer is `403 second-factor.required` with
`details.actionKey: "wallet.settings.change"`; an admin without an active second factor gets
`403 second-factor.enrolment-required`. The panel then calls
`POST /identity/admin/step-up/verify {actionKey, code}` and repeats the PUT. The
`wallet.market-status.changed` row names the proof it spent (`stepUpSessionId`,
`stepUpVerifiedAt`; Hassan L3). Credit issuance (package 2) spends its own admin action the same
way.

Remaining gap (to settle before package 2):

- Refunds that would exceed the cap go to the original card (owner decision); the caller handles
  `wallet.cap-exceeded`.

M3 (closed by #491): the admin step-up blocked package 2 (the admin toggle page) and setting any
production Market to `active` or `frozen` through this endpoint. Identity now offers the admin
step-up and `setStatus` calls it before `save`, so package 2 is unblocked on this point.

`down.sql` must never run in production after launch: it drops every wallet table, and with them
every balance, lot and journal. It exists for development and for the reversibility check only.

The switch is a fence at the database. Prisma has no `FOR SHARE` and modules may not use raw SQL,
so the use cases read the status with a plain read for the friendly answer (`wallet.paused`,
`wallet.frozen`, `wallet.disabled`), and a `BEFORE INSERT` trigger on `journals`
(`check_market_status`) reads `market_settings` `FOR SHARE` and refuses a kind the status does not
allow (active: all; paused: capture, release, expire; frozen: release, expire; off or no row:
none). A status change takes the row lock `FOR UPDATE` (a no-change update after a seed
`INSERT ... ON CONFLICT DO NOTHING` of an `off` row, so two first PUTs queue instead of failing),
so it waits for every journal in flight, and a journal in flight waits for it and then reads the
new status. A use case that loses that race gets the trigger's refusal, runs once more, and
answers from the new status. The same lock makes "never back to off with history" race-free.

Books at COMMIT: deferred constraint triggers on `balances`, `lots`, `holds` and `postings` check,
per customer wallet, that available = postings on the wallet account = the lots' remaining credit
and held = the held holds; a hold that leaves `held` needs a capture or release journal for its
order; an expired promo lot is restored only in the transaction that releases a hold that took
from it; a leg has the currency of its account and of its journal; a closed account never
reopens. A direct UPDATE of a balance, lot or hold, by any role, fails the commit.

A hold is born `held` (insert trigger) and its lots are written in the transaction that creates
it. It leaves `held` only with a capture or release journal of that very hold (`journals.hold_id`)
written in the same transaction, and a wallet's legs on the Market's `holds` account must equal its
held holds at commit. The admin status change sets a 3 s lock timeout and answers `wallet.busy`
(409) instead of queueing the Market's wallet writes behind it. The switch carries a `version`
(settings S4; 0 for no row, +1 per real change, under the row lock): `PUT` sends `expectedVersion`
and a stale one answers `wallet.settings-conflict` (409). The check runs in the use case's unit before
the two-step proof is consumed, so a stale save keeps the admin's proof; the route guard only reads
the proof. The nightly check of the books
runs since marketing 3.1a2 (see "Daily reconcile").

Idempotency keys starting with `sys:` are the worker's; a facade caller may not send them. A
unique violation on `(market_id, idempotency_key)` between two parallel requests is answered
from the first journal (its result, or `idempotency.key-reused`). Facade callers must derive keys
on the server (`<module>:<orderId>:<operation>`) and never pass a client-supplied key unchanged.

Idempotent replay: a retried request with a known key returns its first answer even if the Market
status changed since. `grantCredit`, `placeHold`, `captureHold` and `releaseHold` look the journal
up (under the balance lock) before the switch gate; only new work meets the gate.

Reconciliation: see "Daily reconcile".

## Database design (review of PR #490, 2026-10-25)

Access paths. Every trigger query and every repository query filters on `market_id` and reaches
its rows through an index that leads with it (a db test checks the plans after ANALYZE), except
`customersWithCredit`, see below:

| Query | Index |
|---|---|
| journal balanced, leg currency | `postings (market_id, journal_id)` |
| books: postings on the wallet / on the `holds` account | `postings (market_id, wallet_account_id, account_id, amount_minor)`, index-only |
| books: lots | `lots (market_id, wallet_account_id, remaining_minor)`, index-only |
| books: held holds | `holds (market_id, wallet_account_id, amount_minor) WHERE status = 'held'` |
| lot restore checks | `hold_lots (market_id, lot_id)` |
| hold settled by its journal | `journals (market_id, hold_id) WHERE hold_id IS NOT NULL` |
| lot ledger: takes on a lot, expire journals of a lot | `hold_lots (market_id, lot_id)`, `journals (market_id, lot_id) WHERE lot_id IS NOT NULL` |
| expiry sweep: promo lots, held holds | `lots (market_id, expires_at, id) WHERE source = 'promo' AND remaining_minor > 0`, `holds (market_id, expires_at, id) WHERE status = 'held'` |
| history | `journals (market_id, wallet_account_id, created_at DESC, id DESC)` |

- Each leg carries its journal's wallet (`postings.wallet_account_id`, checked equal on insert), so
  the books sum a wallet's own legs on the `holds` account without a join. A leg on a customer
  wallet belongs to that wallet's journal; a leg on the `holds` account needs a wallet.
- "INCLUDE amount" is written as a trailing key column: Prisma cannot express INCLUDE and
  `db:check-reversible` compares the migration with the schema. The scans are index-only either way.
- `balances_market_id_idx` was dropped: the primary key is the wallet. One query reads the balances of
  a whole Market: `customersWithCredit` (admin Customers filter "Has credit"), by a sequential scan on
  purpose. A partial index `(market_id, wallet_account_id) WHERE available_minor > 0` was measured on
  2026-12-25 (PostgreSQL 17, 500,000 wallets, 1% with credit, warm cache): 27-29 ms without it, 19-22 ms
  with it, but HOT updates of `available_minor` fell from 100% to 0. Not added. Measure again when the
  query averages over 100 ms or the table passes 3 million rows.
- Lots and balances are updated in place on every spend: `fillfactor = 70` and
  `autovacuum_vacuum_scale_factor = 0.02`; holds `fillfactor = 80` (HOT updates).
- Lots, holds and balances reference `accounts (market_id, id, currency)`, and an insert trigger
  requires the account to be a customer wallet (`credit_liability`). Lots and holds expire after
  they are created; a journal names its wallet unless it is a `reverse`, and its hold exactly for
  `hold`, `capture` and `release`.
- `journals.hold_id` and `journals.lot_id` have no foreign key by design: the journal is written
  before its hold, and the unit orders the inserts. The CHECKs (`hold_id` exactly for hold,
  capture and release; `lot_id` exactly for expire) and the commit-time checks keep them
  consistent.
- `reverse` journals have no wallet and cannot post to a customer wallet account today (the
  posting guard refuses it); package 2 defines what a reversal of a wallet journal writes.
- Lot ledger (security re-check N1b): at COMMIT, every lot whose remaining changes, that gains a
  hold lot, whose hold changes status, or that an expire journal names must satisfy
  `original - remaining = held and captured hold_lots + expired by its expire journals`. With
  the books check (lots = available) this ties every movement of credit to the lot a hold or an
  expiry names, so credit cannot move between a wallet's lots (refund credit into an expired
  promo lot, or promo credit spent in place of refund credit). It compares states, so the order
  of the writes does not matter and it does not rely on `xmin`. It also runs for a new lot
  (remaining must equal original). An expire journal must name an expired promo lot of its own
  wallet and post a negative sum to the wallet; a hold lot must name a lot of the hold's wallet
  and currency.
- "Expired" in the database means `expires_at <= now()` (the transaction's start time), the same
  clock as `guard_lot_update`. The sweep decides by the injected Clock; if the application clock
  runs ahead of the database's, an expiry within that skew is refused and retried by the next
  sweep (fails closed). The db tests start their fixed clock in 2020 so that it stays behind the
  database clock.
- The sweeps (`dueLots`, `dueHolds`) are Prisma queries with bound parameters
  (`source = $`, `status = $`, `remaining_minor > $`), so their partial indexes can be used only
  in custom plans. Generic plans for them are unsupported: `plan_cache_mode` must stay `auto` (or
  `force_custom_plan`), and a pooler in transaction mode needs this revisited first. The plan
  test checks them under `force_custom_plan`.
- Savepoints: the "written in this transaction" checks compare `xmin` with the top-level
  transaction id. A row written inside a SAVEPOINT (or a PL/pgSQL EXCEPTION block) carries a
  subtransaction id, so the check refuses it (fails closed). Wallet units must not use savepoints;
  a db test documents the behaviour.
- The books check runs at COMMIT once per touched row (balance, lot, hold, wallet leg), and an
  UPDATE that changes nothing the books read queues no check, so `lockBalance` (a no-change
  update) costs no books work. It stays a Prisma update: modules have no `$queryRaw`, and
  `SELECT ... FOR UPDATE` would have to be a platform named statement. A per-transaction "already
  checked this wallet" marker was not added: any session marker (`set_config`) can be set by the
  same transaction that edits the rows, so it would let a crafted transaction skip the check.

Measured on a throwaway database (PostgreSQL 16, 4 cores, 128 MB shared buffers), seeded with the
row triggers off and then VACUUM ANALYZE: Market AU with 1,000 wallets, 500,000 journals and
1,000,000 postings; Market HV with one wallet of 100,000 journals and 200,000 postings.

| Books query | AU wallet (500 journals) | HV wallet (100,000 journals) |
|---|---|---|
| postings on the wallet | index-only, 500 rows, 0.13 ms | index-only, 100,000 rows, 22 ms |
| postings on the `holds` account | index-only, 250 rows, 0.06 ms | index-only, 50,000 rows, 11 ms |
| lots | index-only, 250 rows, 0.13 ms | index-only, 50,000 rows, 6 ms |
| held holds | index-only, 250 rows, 0.06 ms | index-only, 50,000 rows, 6 ms |
| journal balanced | index scan, 2 rows, 0.07 ms | index scan, 2 rows, 0.07 ms |

All with `Heap Fetches: 0` and no sequential scan. A 3-lot hold (one journal, two legs, a hold,
three hold lots, three lot updates, one balance update; seven books checks at COMMIT), as the
application role: COMMIT 8 to 11 ms warm (247 ms cold) on the AU wallet, and 210 to 241 ms on the
HV wallet. The books cost grows linearly with a wallet's history, about 45 ms per check per
100,000 journals.

The nightly reconciliation job (S6) was rewritten to these conditions in marketing 3.1a2: see
"Daily reconcile".

Growth: `journals` and `postings` are append-only. No partitioning at launch; the composite keys
`(market_id, id)` make time-partitioning of `journals` awkward, so the likely path is archiving
the ledgers of closed orders, never deleting them. Revisit when `postings` passes 50M rows, the
commit-time books check passes 50 ms p95, or one wallet passes 20,000 journals (then add a
checked running total so the books stop summing the whole history).

## What exists in package 1

- Schema `wallet`: `accounts`, `journals` (insert-only, unique `(market_id, idempotency_key)`),
  `postings` (insert-only, deferred trigger: legs of a journal sum to zero, at least two), `lots`
  (only `remaining_minor` changes; only decreases, except a released or expired hold restores it),
  `holds` and `hold_lots` (release restores the exact lots), `balances` (CHECK >= 0, locked
  with a no-change update before every change), `market_settings`. Composite, market-scoped
  foreign keys (`ON DELETE RESTRICT`) tie postings, lots, holds, hold lots, balances and
  journals to their parents inside the schema.
- Facade `WALLET_FACADE` for system callers only (no ordering wiring yet): `grantCredit`,
  `placeHold`, `captureHold`, `releaseHold`, `balanceOf`.
- Customer HTTP: `GET /wallet/me` and `GET /wallet/me/history` (own resources; reads are allowed
  in an acting-as session; nothing here can be spent over HTTP). The history gives no `orderId` for a promo
  grant or a clawback: the reward for an invite carries the friend's order. Admins still see it.
- Spend order: soonest-expiring lot first, promo before refund at an equal expiry; an expired lot
  is never spent. Money is integer minor units. Time comes from the injected Clock; promo expiry
  is calendar months in the Market's time zone.
- Idempotency: the same key with the same request returns the first result; the same key with
  another request answers `idempotency.key-reused`.

## Package 2a: admin credit issuance with maker-checker

Owner decisions of 2026-10-25 (hand-off `customer-wallet-package2a.md`). Backend only; the admin
pages are package 2b.

- An admin issues promo store credit (`grant-promo` journal, promo lot, Market promo expiry, cost
  `promo_expense`) to a customer with a closed reason code (`goodwill`, `service-recovery`,
  `promotion`, `correction`) and an optional note (1 to 500 characters, no control characters).
  The note is stored for the admins and returned only by the admin routes; it never enters a
  journal, an audit row, an event or a log.
- Within both caps the credit is granted at once: the request row is `granted` and names its
  journal. Above either cap (`approval_reason` `issue-cap` or `daily-cap`) it is `pending`, with
  no ledger effect, until a second admin approves (the grant happens then), rejects (closed
  reason: `not-justified`, `amount-too-high`, `duplicate`, `wrong-customer`, `policy`), or it
  expires after `wallet.adminRequestExpiryDays` calendar days in the Market's zone (AU 7). Exactly
  at a cap is within it.
- The daily cap is per admin per calendar day in the Market's time zone (ADR-0005, injected
  Clock), counting the amounts the admin has `granted`, `pending` and `approved` that day;
  rejected and expired requests free it again. Race-safe: an issue first locks the admin's day
  row (`wallet.admin_credit_days`, created on first use, then a lock-only update), so two issues
  by one admin on one day run one after the other and the second counts the first. The db spec
  runs two parallel issues straddling the cap: one is granted, one waits.
- At approval the wallet state, the customer wallet state and the customer balance cap are
  checked again (the same grant code as the facade). The wallet must be `active` to issue or to
  approve; `paused`, `frozen` and `off` refuse, and a `BEFORE INSERT` trigger on the requests
  table reads the switch `FOR SHARE` like the journals' fence. Rejecting works in any state.
- Maker-checker: the admin who asked can neither approve nor reject
  (`wallet.approver-is-requester`), also enforced by a CHECK (`decided_by <> requested_by`).
- Each write spends a fresh admin step-up proof of its own action through `STEP_UP_CONSUMER`,
  inside the unit, right before the first write (as `setStatus`): `wallet.credit.issue` for an
  issue, `wallet.credit.approve` for approve and reject. Both are admin actions (locked) and are
  guarded on their routes with `@RequiresStepUp`. Refusals before that point spend no proof.
- Permissions (protected, platform scope; no seller or customer can hold them):
  `wallet.credit.view` (list, customer summary), `wallet.credit.issue`, `wallet.credit.approve`.
  Writes and both reads are refused in an acting-as session (review S4).
- Idempotency: the client's `idempotencyKey` is unique per Market on the request row; the same key
  and request (admin, customer, amount, reason, note) answer the first result, another request
  `idempotency.key-reused`. The stored fingerprint is a SHA-256 (hex) of those fields joined, so
  the column never holds the note (review S2); the note itself is limited to 500 characters at
  validation. The ledger key is derived on the server
  (`wallet:admin-credit:<requestId>`), never the client's key.
- Audit rows: `wallet.admin-credit.issued`, `.requested`, `.approved`, `.rejected` (each naming
  the step-up session and its verification time) and `.expired` (system). Event:
  `wallet.admin-credit-given.v1` when the money is given (see "What reporting reads" below).
- Worker job `wallet.expire-admin-credit-requests` (every 5 minutes) expires pending requests
  past `expires_at`, one unit each, under the row lock.

HTTP (admin population, CSRF on writes, `no-store`):

| Route | Key | Step-up |
|---|---|---|
| `POST /wallet/admin/credits` `{customerAccountId, amount, currency, reasonCode, note?, idempotencyKey}` | `wallet.credit.issue` | `wallet.credit.issue` |
| `POST /wallet/admin/credit-requests/:requestId/approve` | `wallet.credit.approve` | `wallet.credit.approve` |
| `POST /wallet/admin/credit-requests/:requestId/reject` `{reasonCode}` | `wallet.credit.approve` | `wallet.credit.approve` |
| `GET /wallet/admin/credit-requests?status=pending\|decided\|granted&cursor&limit` | `wallet.credit.view` | none |
| `GET /wallet/admin/customers/:customerAccountId` | `wallet.credit.view` | none |

Tables: `wallet.admin_credit_requests` (never deleted; insert-only except the decision columns,
once, from `pending`; CHECKs tie each status to its columns; the journal it names must be this
request's promo grant of the same customer and amount, written in the same transaction) and
`wallet.admin_credit_days` (the day lock). Indexes: the daily sum reads
`(market_id, requested_by_account_id, local_day, status, amount_minor)` only; the list
`(market_id, status, requested_at DESC, id DESC)`; the sweep a partial
`(market_id, expires_at, id) WHERE status = 'pending'`.

Customer id (review S1, Hassan C1): issue, approve and the customer summary ask identity's facade
`customerAccountOf(context, id)` (identity use case `identity.customer-account-of`, rule
`own-resources`, platform admin only, never acting-as; ids only, no personal data). It answers
only an active customer account of `context.market`; an unknown id, a seller or admin account,
another Market's account and a closed account are absent alike, and the wallet answers
`wallet.customer-not-found` (404). A refusal or a failed call fails closed (`access.denied` /
`access.unavailable`). Units do not nest, so the check runs just before the write unit:

- Issue: before the unit, so a miss spends no step-up proof, takes no day lock and writes nothing.
- Approve: the request is read first (its customer never changes, a trigger fences it), then the
  customer is checked. A miss leaves the request **pending** and spends nothing; a checker
  rejects it with `wrong-customer`, or it expires. (Chosen over an automatic rejection: a
  decision stays with an admin, and the request may be valid again if the account is reopened.)
- Accepted race: an account closed between the check and the commit of the grant (a few
  milliseconds). The credit then sits on a closed account where nobody can spend it, and the
  audit row names it; an admin can reverse it once the `reverse` journal exists.
- A replay of a known key for a customer closed since answers `wallet.customer-not-found`
  instead of the first answer.
- The facade's `grantCredit` (system callers) still does not check the customer: its callers
  (ordering, refunds) carry a customer id from their own records.

### Review notes for later (PR #522, 2026-10-26)

- D1 (Mojtaba): the `decided` list (`status IN ('approved','rejected','expired')`) scans: the
  list index leads with one `status`, and the cursor's `OR` is a filter, not an index condition.
  Fine at today's volume; when it grows, add a partial index
  `(market_id, requested_at DESC, id DESC) WHERE status IN ('approved','rejected','expired')`
  and write the cursor as a row comparison `(requested_at, id) < ($1, $2)`.
- D2 (Mojtaba): the journal guard on the requests table matches `xmin = pg_current_xact_id()`.
  Inside a savepoint (a subtransaction) the journal's `xmin` is the subtransaction's id, so the
  guard refuses: it fails closed. No code uses savepoints today; note it on the trigger if one
  ever does.
- D3 (Mojtaba): the expiry sweep takes 100 due requests per run (every 5 minutes), oldest first.
  Rows that fail every time stay at the head and could starve the rest. When it matters, order
  the ids that failed last run at the end (or log and skip them after N failures).
- S3 (Hassan): within the caps one admin can still credit a customer they control, up to the
  daily cap every day (and again just after midnight in the Market's zone). Maker-checker does not
  cover that. Recommended: a daily report of admin credit by customer and by admin (sum, count,
  admins involved) for the finance team, before the wallet goes live in production.

## Out of scope

Admin UI (package 2b), gift codes, checkout wiring, refunds to the wallet, cashback, notifications, the `reverse`
journal use case (the kind exists in the CHECK for package 2).

## Review in System requests (Admin Inbox, area money)

The Market switch still changes at once; where the Market reviews area money (on by default, high
risk) it also opens a System request in the same unit and needs the admin's `note` (400 on `note`
without one). The answer adds `request: {id, number}`. A rejected or withdrawn request is restored
by `WalletStatusReverter`, audited as `wallet.market-status.reverted` (part of the switch's
history); going back to `off` once the Market has journals is refused as `changed-since`.

## What reporting reads (Net revenue PR 1.2, 2026-12-24)

`WALLET_REPORTING_FACADE` (contracts/wallet-reporting.facade.ts) answers the credits admins gave,
rule `system`, in read-only units: `adminCredits` by id (1 to 100) and `adminCreditsGiven` by a window
of the instant given (`[from, to)`, by id after a cursor, at most 500 a page).

- Only `granted` and `approved` requests. The instant given is `requested_at` when granted at once
  and `decided_at` when approved. Id, amount, currency and instant only: never the customer, an
  admin, the note, the reason or the journal.
- Admin credits only. A promotion's cashback or referral reward is also a `grant-promo` journal here;
  it is read from promotions, so it is never counted twice. Refund credit is not a cost and is not
  answered.
- The Market's wallet switch does not matter: money already given stays given.
- `wallet.admin-credit-given.v1` (payload `{ creditId }`, aggregate = the request, version 1) goes to
  the new `wallet.outbox` in the unit that writes the journal: once, at the grant or at the approval.
  A pending, rejected or expired request publishes nothing. An admin credit cannot fail after it was given; one
  that is taken back publishes `wallet.admin-credit-taken-back.v1` (last section).
- Since marketing PR 6.3 D also `pointsCreditCost`: how many credits were given for points in a window (at most
  400 days) of one currency, and their sum, for the row Points rewards of Marketing cost. Not `system`: both
  keys of that card, for a platform admin acting as themselves. The grants are told by their reason
  (`POINTS_CREDIT_REASON`, which loyalty uses to give them) and counted on the day of the grant, whatever became
  of the credit. No customer, account or journal leaves the module.
- The credits taken with points, one by one, for Net revenue: `pointsCredits` and `pointsCreditsGiven`, rule
  `system`, as the two reads of admin credits. The id is the grant's journal. `wallet.points-credit-given.v1`
  (payload `{ creditId }`, aggregate = the journal, version 1) goes out in the unit of the grant, once per key.
- Reporting subscribes (`reporting.net-revenue-admin-credit`, `reporting.net-revenue-admin-credit-taken-back`,
  `reporting.net-revenue-points-credit`).
- The window read has no index on `decided_at`: it walks the given requests of the Market. Fine while
  admin credits are few (FE-20261224-referral-credits-window-index).
- Migration `20261225105000_promotions_wallet_outbox` (with promotions' outbox).

## Clawback of a promo grant (customers phase 4c-2)

`wallet.claw-back-credit` (system) takes back up to the asked amount from the unused remainder of
the promo lot a grant journal created, as a `clawback` journal carrying that lot (wallet debit,
promo expense credit). Spent credit is never taken: the answer says what was taken, 0 with no
journal when nothing is left. It is allowed while the wallet is active, paused or frozen, and the
idempotency key replays. Migration `20261117150000_wallet_clawback` widens the kind and lot checks,
indexes lots by journal, and teaches the lot ledger and status fences the new kind; `down.sql`
refuses while clawback journals exist.

## Saved filters (super list phase 4, PR10)

The admin Credit requests list (`admin.wallet.credit-requests`, key `wallet.credit.view`) has
saved filters through `lists` (`application/saved-filters/list-definitions.ts`). `requestedBy=me`
is saved as `me`, so it means whoever opens the filter. Sharing one needs the new unprotected key
`wallet.saved-filter.share` (with the protected view key); no role is seeded with it. See
docs/modules/lists/notes.md. In the admin panel since accounting PR 0.1: the document keeps the
words of the filter panel (the date as the preset `requested`, `requestedBy` only as `me`), never
search text or an account id.

## Balances of many customers for the admin Customers list (24 Dec 2026)

- `WalletFacade.adminCustomerCredits` (at most 500 accounts) and `adminCustomersWithCredit` (who has
  money to spend, up to the caller's limit, with `more`) answer an admin with `wallet.credit.view`.
  Both answer `wallet.disabled` while the Market's wallet is off. A customer without a wallet account
  has 0. Only the balance leaves the module, never an entry.

## Return of credit an order spent (marketing 3.1a, 25 Dec 2026)

`WALLET_FACADE.returnCredit` (use case `wallet.return-credit`, rule `system`) gives back credit an
order spent, for a refund (`order-refund`) or a cancel (`order-cancelled`). Nobody calls it yet:
ordering does from 3.1b. No admin or buyer call exists.

- It names the order, not an amount of trust: the wallet finds the captured hold of that order and
  customer, and never gives back more in all than the hold took. A hold that is held or released
  answers `wallet.hold-not-captured`, too much answers `wallet.return-exceeds`.
- **The same lots, no new lot.** The credit goes back in the reverse of the spending order (the
  longest lasting first), so a lot keeps its source, its end date and its funding. A promotion's
  credit cannot become refund credit or live longer by being spent and refunded.
- A part whose lot has expired meanwhile goes to `breakage_income`, as if the sweep had taken it.
  The answer says how much (`expired`); the caller decides what the buyer is told.
- `wallet.hold_returns` (insert-only) says what each `return` journal gave back, lot by lot. The
  journal's legs: order clearing out, customer wallet and breakage income in.
- Owed whatever the state: allowed while the Market's wallet is active, paused or frozen (it cannot be
  off once it has journals), on a
  frozen customer wallet and over the balance cap. Only a closed customer wallet refuses
  (`wallet.account-not-active`); the caller must handle it.
- The idempotency key replays the first answer. Every new return is audited as
  `wallet.order-credit.returned` (system).
- The database checks it by itself: a return row only inside the unit of its return journal, on a
  captured hold; `expired` must agree with the database clock (a difference at the very end of a
  lot refuses the unit, and the caller tries again); at commit the legs equal the rows and no lot
  gets back more than the hold took from it.
- Migration `20261225161000_wallet_credit_return`; `down.sql` refuses while return journals exist.
- Known gap: cashback that was spent before its order is refunded cannot be clawed back
  (FE-20261225-wallet-spent-cashback-refund). Promo credit is not spent in a shop the buyer belongs
  to: see "Two rules before the switch".

## Daily reconcile (marketing 3.1a2, 25 Dec 2026)

Worker job `wallet.reconcile` (daily, use case `ReconcileWallet`, rule `system`) checks each hosted
Market's books against themselves. It changes no money and repairs nothing; it runs in every state.

- `wallet.balance-mismatches`: one statement, so one snapshot. Per wallet, postings = available =
  remaining of its lots, and held holds = held; the `holds` account = all held holds.
- `wallet.unbalanced-journals`: every journal, 10,000 at a time in id order, whose legs do not sum
  to zero or that has none. By id, not by `created_at`: the unique index on Market and id serves it, no
  index holds `created_at` alone. Journals are insert-only, so the pages need no shared snapshot; one
  committed late with an id already passed is read by the next run. When a page cannot be read, what
  was found before it is still reported and the run then fails (`job.failed`). At most 5 million journals a run, then `wallet.reconcile.incomplete`.
- Both are named statements (`platform/persistence/named-statements.ts`): the raw read port allows no
  `SUM`. They run in a read-write unit that writes nothing, under the login role's
  `statement_timeout` (30 s, checked at start-up).
- Measured on 100,000 wallets, 1 million journals and 2 million postings: 2.3 s and 48 ms a page.
- A mismatch: one error line each (`wallet.reconcile.mismatch`: the check and the account or journal
  id), at most 100, and one event `wallet.books-mismatched.v1` with the count only. Notifications makes
  it one admin notice a run (`admin.wallet-books-mismatch`, urgent at launch), for admins with
  `wallet.settings.view`. It comes again with every run until the books agree. A
  Market that saved its list of urgent alerts before this kind existed gets it as a normal notice
  until an admin adds it in Settings.
- "Daily" is every 24 hours, not a fixed hour: the first run falls at a random point of the 24 hours
  after a worker starts, and a restart or a second worker can add a run (and a notice).
- What to do: read the error lines, find the journals of that account, and pause the wallet if new
  mismatches appear. Never edit a balance by hand.
- The same comparison is asked every night by `commission-payouts` for the admin page Money checks, through
  `WalletMoneyCheckFacade.compareBooks` (system rule, use case `CompareWalletBooks`; accounting 1.4). It writes nothing
  and answers ids, amounts and whether the whole book was read.

## Who may spend: the buyer's confirmation (marketing 3.1e, ADR-0066)

The wallet declares the step-up action `wallet.credit.spend` (audience `customer`, always on).
`identity` owns the code, the proof and the 48 hour lock; see "The buyer's confirmation before
spending store credit" in `docs/modules/identity/notes.md`. The wallet itself does not ask for a
confirmation: the caller that spends (checkout) does, before it places a hold.

How checkout asks (3.1e, part 2):

- After the amounts are compared with the ones the buyer saw, and before anything is reserved, stored,
  held or charged, Pay with credit calls `IdentityFacade.creditSpendCheck`. A card alone never asks.
- `409 ordering.credit-locked` (`details.until`): the sign-in details changed lately; paying by card
  works. `409 ordering.credit-confirmation-required`: the buyer confirms with a code, then sends the same
  Pay again. No answer from identity, or the orders cannot be read: `503 ordering.payment-unavailable`.
- `aboveLimit` = the credit of this order plus the credit of the account's orders placed in the last 24
  hours, cancelled ones left out, is more than `wallet.spendAtCheckout.confirmAboveMinor` (AU 20000). An
  order that was refunded still counts.
- `POST /orders/summary` says it early in `credit.confirmation` (`needed`, `not-needed`) and
  `credit.lockedUntil`. When the check cannot be read, `credit` is null: the card is offered alone.
- A refused attempt counts as one of the customer's payment attempts.
- Where credit can be spent, the customer's "password changed" and "email changed" mails say how long
  the credit is locked.

## Store credit in ordering: refunds (marketing 3.1b, part 1, 25 Dec 2026)

Spec: store credit is a way to pay, applied last; no total, tax, commission or seller ledger row
changes. Nothing writes a credit amount yet: checkout does in a later part, behind its own switch.

- Stored (20261225166000, checks validated by 166050): `orders.credit_amount`,
  `seller_orders.credit_amount` (the parts add up to the order's, deferred trigger) and
  `refunded_credit_amount`; `refunds.credit_amount`, `card_settled_at`, `credit_retry_at`. The credit
  amounts are written once: the app role has no UPDATE on them.
- Split (`cardPartOf`): the card first, up to what it paid for the seller order and has not got back;
  the rest is credit. Fixed when the refund is reserved, under the seller order's row lock. A CHECK
  holds that neither way of paying gets back more than it paid.
- Order of settling: the card part (Stripe, the refund's own key), then `card_settled_at`, then
  `WALLET_FACADE.returnCredit` with the key `ordering:<refundId>:credit-return`, then succeeded with one
  credit note for the whole. A refund of credit only is written with `card_settled_at` set and never
  reaches Stripe. Once the card part is settled the refund can only succeed (CHECK).
- Only the worker (`ordering.settle-refunds`, every minute, refunds older than a minute) returns
  credit: the wallet takes it from the system actor alone, and a request never acts as the system. So a
  refund with a credit part answers `pending` to the person who asked and is done a minute or two later.
- The wallet does not answer: tried again after as long as the refund waited so far (5 minutes to an
  hour, `credit_retry_at`), at any age, so refunds that wait never fill the worker's batch of 20 and
  keep card refunds past Stripe's 24 hour key; after two hours the admins are told. Any other refusal (the buyer's wallet is
  closed): error line `ordering.refund-credit.refused` with the code, one event
  `ordering.order-credit-stuck.v1` and one admin notice (`admin.order-credit-stuck`, urgent at launch, for
  `ordering.order.refund`), and one try a day (`credit_retry_at`). One notice per refund
  (`credit_alerted_at`). It never goes to the card instead.
- `findPending` leaves out an order without a PaymentIntent: an order paid wholly by credit is part 3.1c.
- The audit action `ordering.refund.requested` names the credit part of the amount.
- The refund emails say that the refund goes back the way the buyer paid: card, store credit or both
  (text approved by the owner, 25 Dec 2026).

## Store credit in ordering: payment and cancel (marketing 3.1b, part 2, 25 Dec 2026)

Still dormant: checkout writes no credit and places no hold before part 3.

- `OrderState.credit` (absent = none); the card pays `cardDueOf(order)`. A PaymentIntent that holds
  another amount is voided, as before.
- Steps of `completePayment`: stock commit, `captureHold` (`ordering:<orderId>:credit-capture`), card
  capture, confirm. Final refusals (hold expired or gone, wallet frozen, disabled, not found or
  closed): the card is voided, the stock goes back, the order is cancelled `payment-failed`. No answer
  is tried again; so is a fault of ours, with an error line (`ordering.order-credit.failed`).
- For an order with credit a refused card capture is believed only after reading the PaymentIntent:
  `taken` (Stripe forgot our key after 24 hours and the money was taken before) goes on to confirm,
  `cancelled` or `unpaid` cancels the order, anything else is tried again. Orders without credit
  keep the old rule (FE-20261225-card-capture-refused-check).
- `ordering.finish-credit-orders` (worker, every minute): orders with credit still `authorised` ten
  minutes after the card held the money (`orders.credit_finish_at`, set in the same unit). Each try is
  claimed first (`credit_finish_attempts`), so two workers never run one order at once. Every 5 minutes
  for ten tries, then one event `ordering.order-payment-stuck.v1` and one admin notice
  (`admin.order-credit-stuck`, step `payment`), then waits of 10, 20, 40 minutes up to 6 hours. It never
  gives up.
- Cancelled before payment: the subscriber `ordering.settle-cancelled-credit` on ordering's own
  `ordering.order-cancelled.v1` releases the hold; credit already taken is returned in full
  (`order-cancelled`, key `ordering:<orderId>:credit-return`). A refusal is retried by the outbox and
  dead-lettered with an alert at the end. It does not depend on `tax.refundCredit.enabled`. A paid
  order is left to its refunds.
- What to do on the payment notice: read the error lines of the order (`ordering.order-credit.*`,
  `ordering.finish-credit-orders.failed`) and look at its PaymentIntent in the Stripe dashboard. Wallet
  or Stripe unreachable: nothing by hand, the worker finishes it. One case never ends by itself: the
  card was charged, the confirmation was not written, and another order of the same cart was confirmed
  meanwhile. Then refund the whole PaymentIntent in the Stripe dashboard and have the order cancelled by
  an engineer with its `ordering.order-cancelled.v1` event, which gives the credit back. Never edit the
  wallet by hand.
- Migrations 20261225166100 (columns, CHECKs, grants), 166120 (partial index, CONCURRENTLY) and 166150
  (validates the CHECKs).

## Store credit in ordering: checkout (marketing 3.1b, part 3, 25 Dec 2026)

Everything is off: `wallet.spendAtCheckout` is `enabled: false` in Australia, and start-up refuses
`true` until the deploy and a full try with Stripe in test mode. The try runs on a branch that lifts the
refusal; the pull request that switches a Market on removes it. `true` also needs
`identity.creditConfirmation` switched on, or every payment with credit would stop. It also needs `tax.refundCredit.enabled`, or a refund could not give the credit back.

- Three operations of the customer's own session, `own-resources`, refused to an admin acting as the
  customer: `wallet.own-spendable-credit` (expired credit the sweep has not taken yet is not counted),
  `wallet.hold-own-credit` and `wallet.release-own-credit`. The account is always the session's.
- `POST /orders/summary` answers `credit` (`available`, `usable`, `cardAmount`, `held`) or null: switched
  off, wallet stopped or not answering, a cart without an address.
- `POST /orders/pay` takes `useCredit: true` with `expectedTotal` and `expectedCredit` (the `total` and `usable` the
  buyer saw), both required then: the card never pays more than the buyer agreed to. Another credit
  amount now is `409 ordering.credit-changed` with `details.credit`, before anything is reserved.
- `usable` is the balance up to the total, lowered so the card pays at least `minimumCardMinor` (AU 50).
  Credit for the whole total leaves the card nothing (next section).
- The credit is split over the seller orders by their totals (largest remainder, the earlier position
  first) and frozen on both.
- The hold is the last step before the card: `ordering:<orderId>:credit-hold`, until three hours after
  the payment window, so the sweep of unpaid orders (one hour after it) always comes first. A refused
  hold cancels the order (`payment-failed`) and answers `ordering.credit-changed`; no answer from the
  wallet is `ordering.payment-unavailable`. The card is never charged more instead.
- When the card is refused, checkout releases the hold itself at once, so the buyer can try again with
  the credit. The key is the one of `ordering.settle-cancelled-credit`, which repeats it harmlessly.
- An unfinished bank check keeps its credit in `held` until that order ends.
- `ordering.finish-credit-orders` reads where the card's money stands before it runs the payment steps: a
  store that gives no acceptance deadline any more (ADR-0064) cancels an order only while its card is
  not charged.
- The site's checkout is 3.1d part 2, below.

## Store credit in ordering: an order credit pays in full (marketing 3.1c, 25 Dec 2026)

Behind the same switch, off. No card, no Stripe call, no ConfirmationToken.

- `POST /orders/pay` with `useCredit` and `expectedCredit` equal to `expectedTotal`. The answer is
  `authorised` without a client secret, as for a card that holds the money: the site polls the order.
- Checkout holds the credit, then marks the order `authorised` without a PaymentIntent and writes
  `ordering.order-covered-by-credit.v1` in the same unit. `ordering.confirm-credit-order` runs the
  steps of a card payment on it as the system: stock, credit, confirmed. The buyer's own session never
  takes the credit. `ordering.finish-credit-orders` looks at the order ten minutes later all the same.
- Stock gone, hold expired or wallet stopped: the order is cancelled and its event gives the credit back.
  A store without an acceptance deadline cancels it too, also when the credit was taken: it goes back
  whole.
- `orders_captured_source_check`: a captured order has a PaymentIntent, or credit for its whole total.
  So every captured order can be refunded, and the deadline jobs no longer look at the PaymentIntent.
- Refunds, cancels and deadline cancels of such an order are credit only, by the worker.
- Reports: totals, commission and seller share do not change, so credit spent counts as money in. The
  Stripe fee of such an order is known to be none: its `payments.fee_reads` row is `read` without a
  reference (`withoutCard` of `orderPaymentRef` and `capturedPayments`), not `failed` (unknown).
- Migrations 20261225170000 and 170010 (CHECKs, NOT VALID), 170050 and 170060 (validate them). Their
  downs refuse while such an order exists.
- Deploy the API and the worker together before the switch: an older worker does not know the event.
- Before the deploy, this must answer 0, or 20261225170050 stops the migration (a captured order that neither a
  card nor credit paid; look at each such order by hand):
  `SELECT count(*) FROM ordering.orders WHERE payment_state = 'captured' AND stripe_payment_intent_id IS
  NULL AND credit_amount <> total_amount;`

## Store credit on orders and documents (marketing 3.1d part 1, 25 Dec 2026)

Store credit is a way to pay: it is shown under the total and changes neither the total nor the GST.

- `storeCredit` and `cardAmount` on every order body (buyer and admin); together they are `total`. A
  seller is never told how the buyer paid: its orders have neither, and its document has `payment: null`.
- The order document has `payment: {storeCredit, card}`; the admin document prints both lines.
- The admin order page shows both, and on a refund the part that goes back as credit (`storeCredit`).
- Pages show nothing new for an order paid by card alone, or when an older API leaves the fields out.
- Texts that said "to your card" have a second version for an order with store credit (en, fa, ar draft).
- The refund emails say that the money goes back the way the buyer paid: to the card, the store credit,
  or both (approved by the owner on 25 Dec 2026).
- The seller ledger and the reports get the same figures however an order was paid; a test in
  `ordering-checkout-credit.db-spec.ts` holds that.

## Store credit on the buyer's checkout page (marketing 3.1d part 2, 25 Dec 2026)

- Everything shown comes from `credit` of `POST orders/summary`. Null (the switch is off): the page has
  no word of store credit. Figures that do not add up to the total count as null.
- The switch stands in Payment method, off until the buyer turns it on. Pay then sends `useCredit` with
  the credit shown; the Pay button has what the card pays. Card amount zero: no card fields, no token.
- `confirmation: needed`, or Pay answering `ordering.credit-confirmation-required`: the page mails a
  code and shows the six boxes. "Confirm and pay" goes on with the same order. With Apple Pay or Google
  Pay the buyer presses Pay again, since a wallet opens only from a press.
- `lockedUntil`, `ordering.credit-locked` or `credit.locked`: the switch is off and disabled, the page
  gives day and time in the browser's zone, and the card stays open.
- `GET wallet/me` has `spendsAtCheckout` (the same two Market switches as ordering's `storeCredit`). The
  Rewards page reads it instead of the constant `CREDIT_SPENDS_AT_CHECKOUT`, which is gone.

## Two rules before the switch (25 Dec 2026)

**Promo credit in the buyer's own shop (R7).** Promo credit (every lot that did not come from a refund) is
not spent on an order that has a line of a shop the buyer belongs to. "Belongs to" is identity's rule
`ownAccountTiedToSeller` with `ever`: the buyer's sign-in address is that of a team member of the shop, a
removed one too. It compares addresses only: a person who buys with a second address is not found, so
the rule deters and does not prevent.

- One such shop in the order is enough: the whole order then takes no promo credit. Credit from refunds
  stays usable, because it was the buyer's own money.
- `spendableCredit` answers `withoutPromo` beside `spendable`; ordering offers that figure and asks
  `holdOwnCredit` with `withoutPromo: true`, so the wallet itself takes refund lots only. The flag is part
  of the request's fingerprint: one key cannot be used with and without it.
- Identity is asked only when the buyer has promo credit. If it cannot say, the summary shows no credit
  and Pay with credit is `ordering.check-unavailable`; the card stays open.
- The page shows only the smaller figure; it does not say why.

**The 24 hour limit, read again.** Two payments at once with two carts could each pass
`confirmAboveMinor` alone. After the order is stored, checkout reads the 24 hour total again (it now
holds this order) and asks `creditSpendCheck` again. If the answer is no longer "allowed", the order is
cancelled (`superseded`) and its stock given back before any credit is held or card charged. Two such
payments can both be given up; the buyer confirms and pays again.

## What a customer is told of their own credit (marketing plan PR 3.9, 25 Dec 2026)

Two reads on the facade, for the buyer's savings and activity (docs/modules/promotions/notes.md, "Savings and
activity"). Both are `own-resources`, for a customer session only, refused in an acting-as session, and work in
every state but off.

- `ownCreditMovements`: grants, used credit, returns, expiries and clawbacks, newest first by keyset. A hold and
  its release are no movement; a capture has the amount of its hold. A row can be zero (credit returned after it
  had expired). `orderId` is what the journal carries: for an invite reward that is the friend's order, so a
  caller must not pass it on.
- `ownPromoCreditSpent`: the promo lots of the holds captured in a window, less what was returned to them since.
  It goes through the journals of the wallet (`market_id, wallet_account_id, created_at`), because captured holds
  have no index by wallet.

## Credit requests in the dashboard's work queue (dashboard added cards PR 1, 2026-12-25)

`wallet.count-credit-requests` (`wallet.credit.view`, platform admins only) counts the credit
requests a second admin can still decide, through the new `WalletWorkQueueFacade`. A request past
its expiry that the sweep has not closed yet is left out. The count carries no amount and no person.

## One Store credit page in the admin panel (accounting PR 0.5, 26 Dec 2026)

- `/store-credit` (Accounting, `wallet.credit.view`) replaces Issue credit and Credit approvals. The old addresses
  redirect for good and keep `?customer=`, `?view=` and `?status=`. The list is the page; **Give credit** is a dialog
  from the button, a row's menu or `?customer=<account id>`. A link never fills in an amount.
- Two permissions of two modules, each used alone: names in the list and the search by name need
  `identity.customer-account.view`; the customer dropdown of the dialog and the link to the customer need
  `customers.customers.view`. Without the second, the dialog takes a full account id.
- `viewCustomerWallet` answers `customerName` and `customerEmail` too (null when not allowed or not known), so the
  dialog says who gets the credit; without them it shows the whole id.
- The idempotency keys live in the page, not in the dialog, one per credit whose answer was lost: closing the dialog after a lost answer and sending the
  same credit again is the same request.
- Fixed with it: a Status filter that the chosen tab does not hold made the API refuse the list (`outside-view`).
  The filter offers only the tab's statuses, and changing the tab drops a status the new one does not hold.
- What the platform owes in credit, expiry totals and taking credit back: accounting PR 2.6, last section.

## The numbers of the wallet are admin settings (commission, payouts and money settings PR 6, 26 Dec 2026)

Owner's request: the numbers are changed in the panel, not by a release. Seven values of the Market file (balance cap,
promo expiry, the two caps of an admin, request expiry, "expiring soon", the confirmation limit) are now dated limits.
Mechanism and reasons: ADR-0078. Not editable, on purpose: `minimumCardMinor` (the payment provider's limit) and
`spendAtCheckout.enabled` (its own switch-on conditions).

- **Tables.** `wallet.limit_versions`: one row per change, a chain per setting, never edited after its start, never deleted
  (trigger). `wallet.limit_locks`: one row per Market that serialises the writes. The hard bounds, the 72 hours and the second
  admin are in `domain/wallet-limits.ts` and in CHECKs; change both together, in a new migration.
- **Reading.** Every flow asks `WalletLimitsReader.inForceAt(market, now)` in its own unit. No row: the file. A row outside
  the bounds or a failed read throws, so no credit moves; there is no fallback.
- **What waits.** Raising the balance cap, a cap of an admin or the confirmation limit, and any change of the promo expiry: 72 hours.
  Raising a cap of an admin also needs a second Platform Administrator, because these two numbers decide when a credit needs
  one; the 72 hours count from the approval. Both admins must have had the role for 3 days with two-step on, so one person
  with a fresh second account cannot do it. Lowering, and the two display times, are at once.
- **What a change does not touch.** The end date of credit already given, the expiry of a request already made, a balance
  above a lower cap.
- **Who hears of it.** Request, approval and cancel write an audit row, which is also a security event. Those three and the start send
  `wallet.limit-changed.v1` (setting and news only, no amount); notifications tells every admin with `wallet.settings.view`.
  The start has no request, so the job `wallet.announce-limits` finds it every 10 minutes and marks `announced_at`. The new
  number counts from its start, whether or not the job ran. A start that nobody was told of for 7 days (the worker was down)
  is no longer news and is not sent; the history shows it.
- **Release.** API and worker nodes first, then the panel. Change no number until all of them run this version: an older node
  reads the Market file.
- **The page of a buyer** asks the confirmation limit through `ownSpendConfirmLimit`; checkout reads the same value.
- The way back (`down.sql`) is refused once a change has started: it would bring back the numbers of the file unnoticed.

## Settling a customer's credit before the account is deleted (27 Dec 2026)

Any credit blocks the deletion of a buyer's account (customers, blocker `wallet-balance`), and the Privacy policy
says support settles it with the buyer. `wallet.settle-credit` (`POST /wallet/admin/customers/:id/settlements`)
does that: one admin, permission and step-up action `wallet.credit.settle`, a support ticket and the customer's
agreement.

- All or nothing. The admin sends the promo and refund amounts the screen showed; if the wallet holds anything else,
  or credit is held for an order, nothing is settled (`wallet.balance-changed`, `wallet.credit-held`).
- Promo credit is given up: `breakage_income`. Refund credit is the customer's own money: paid back outside the
  wallet (`refund_clearing`, with the payment reference) or given up (`breakage_income`). No money moves here.
- `wallet.credit_settlements` is insert-only, one row per settlement; each lot gets one journal of kind `settle`
  that names it. A deferred check at commit compares the sum of the journals with the row; that the wallet is
  emptied and holds nothing for an order is checked by the use case only, under the balance lock. `down.sql` refuses while a
  settlement exists.
- It works while the Market wallet is active, paused or frozen, not when it is off. A frozen customer wallet is refused.
- A pending deletion that was blocked goes on by itself: its job retries. New credit before then (points, cashback)
  blocks it again, and is settled again.
- The payment reference must hold a letter and no run of 12 digits, so that no card or account number is stored.
- Taking back one wrong credit without the customer's agreement is the last section.
- Release: migration, then every API node, then the panel and the site.

### A second admin, a daily limit and an email (27 Dec 2026)

Both had to be in before refund credit is granted or credit can be spent at checkout. Today only promo credit is granted.

- Every settlement is a row of `wallet.credit_settlement_requests`: `settled` at once, or `pending` and then `approved`,
  `rejected` or `expired`. One that is carried out has a row with the same id in `credit_settlements`.
- The two caps are the ones of giving credit (`admin-issue-cap`, `admin-daily-cap`, dated limits). The refund part above the
  issue cap, or all that the admin settled that day above the daily cap, waits for a second admin (`wallet.credit.approve`,
  never the one who asked). Settling and giving are counted apart. A pending request expires as a credit request does
  (`request-expiry-days`), by the job `expire-settlements`.
- Approving makes every check again. If the balance changed, it is refused: reject it and ask again with the new amounts.
  A disabled customer is refused too, because they would not get the email; the request can still be rejected. A mail that
  is skipped for want of an address is logged as a warning (`credit-settled-mail.skipped`).
- The two-step code is given for one thing: that customer with those amounts, or the approval or rejection of that
  settlement. The refusal names it (`details.subject`).
- A payment reference names one standing settlement (settled, pending or approved), whatever its case and punctuation. After a rejection or an
  expiry it may be used again: the payment was really made.
- One pending settlement per wallet.
- `wallet.credit-settled.v1` carries the id only. notifications reads the amounts through `WALLET_SETTLEMENT_FACADE`
  and sends `notifications.credit-settled` to the address of that moment.
- So that the address still exists then, the deletion of an account waits 24 hours after its last settlement
  (`SETTLED_WAIT_HOURS`, customers); the job tries again by itself. If the wallet cannot answer, the deletion waits too.
- The panel has a short queue (`/store-credit/settlements`), not a super list: one per customer, each expires, at most 50
  shown. A history of all settlements is FE-20261227-store-credit-settlements-list.
- A journal now takes its postings only in the transaction that wrote it (FE-20261227-wallet-seal-journal-postings).
- Before the release this must find no row, else the migration stops (a payment named by two settlements):
  `SELECT market_id, regexp_replace(lower(payment_reference), '[^a-z0-9]', '', 'g') AS key, count(*) FROM wallet.credit_settlements WHERE payment_reference IS NOT NULL GROUP BY 1, 2 HAVING count(*) > 1;`
- Release, in this order: migration, every worker, every API node, the panel. An older worker knows no subscriber for
  `credit-settled` (that email would be lost) and no 24-hour wait. An API node of the release before cannot settle after the
  migration (refused, nothing written). A role that settles or decides needs `wallet.credit.view` too.

## What we owe, and taking back a wrong credit (accounting PR 2.6, 27 Dec 2026)

**The figures.** `wallet.view-credit-summary` (`GET /wallet/admin/credit-summary`, `wallet.credit.view`): what customers hold,
what of it ends within 30 days, and the credit requests a second admin can still decide. One read-only unit. `owed` holds credit
on hold for orders, and expired credit that the sweep has not written off yet. `owed` adds up every balance (51 ms with 300,000 wallets):
near a million wallets, cache it for a moment or keep a running total; an index on the amounts would not help.

**Taking back.** `wallet.take-back-credit` (`POST /wallet/admin/credit-requests/:id/take-back`) takes all or a part of what is left of
one credit an admin gave. Never credit that was spent, is held for an order or has expired, and never points credit. Cashback and invite rewards: next section.

- It is a row of `credit_settlement_requests` with `kind = 'take-back'`, and so has the flow of a settlement: the permission and step-up action
  `wallet.credit.settle`, one pending request per wallet, the second admin (`wallet.credit.approve`, never the one who asked), the expiry, the queue.
  It never writes `credit_settlements`: that table means "the customer agreed, and the deletion waits 24 hours for the email".
- The money moves by one `clawback` journal (reason `credit-taken-back`) that names the lot of the credit. Nothing is changed or deleted.
- The two caps are those of giving. The issue cap is on the amount **plus** what was already taken of this credit, by any admin, so
  splitting does not avoid the second admin. The day total counts the admin's settlements and take-backs together.
- Customer, wallet and lot come from the credit's row, never from the request. An active or a frozen wallet is fine, a closed one is refused. A disabled
  customer is fine too (a settlement refuses them, because they would not get the email).
- The two-step code is given for `take-back` of that credit with that amount: a code for a settlement does not fit, nor the reverse. The approver
  sends the `kind` the screen showed; a missing one means `settle`, and a mismatch is refused before the code is spent.
- The database holds it too: a deferred check, both ways, wants exactly one matching `clawback` journal for a carried-out take-back, and a take-back row for
  every `clawback` of an admin credit. The promotions clawback of its own grants is not touched.
- The customer sees "Store credit taken back" and the amount, never the reason, the ticket or the admin. The email is in the next section.
- `wallet.admin-credit-taken-back.v1` (`{ creditId }`) makes reporting read the credit again, so Net revenue counts only what stayed given.
- Emptying a wallet before an account is deleted is a settlement, never this: only a settlement has the customer's agreement and the email.

**Release**, in this order: migrations `20261225193200` and `20261225193210`, every worker, every API node, then the panel. The panel must come last: an API node
of the release before would show a take-back as a settlement, or fail to load the queue when it has no ticket, and the database refuses its approval. **Before going back to the older release, decide every
pending take-back** (`SELECT count(*) FROM wallet.credit_settlement_requests WHERE kind = 'take-back' AND status = 'pending'` must be 0).
Wait too until `wallet.outbox` is drained: an older worker knows no subscriber for `wallet.admin-credit-taken-back.v1`, and Net revenue would keep the credit.
`down.sql` refuses while a take-back exists.

## Taking back cashback and invite rewards, and the email (30 Dec 2026)

Clause 10 of the Terms ("Misuse") promises it. One flow, one more source of credit:

- `POST` and `GET /wallet/admin/promotion-credits/:grantId/take-back`, where the grant is the wallet journal that gave the credit. Only a `grant-promo` journal by the
  system with the reason `promotion` counts: never points credit (`FE-20261226-points-credit-take-back`), never an admin's own credit. The reasons are
  `misuse`, `not-justified` and `duplicate`. Permission, two-step code, limits, second admin, queue and journal are those of the section above; the code is
  given for `take-back-promotion` of that grant with that amount. The audit action is `wallet.promotion-credit.taken-back`.
- `credit_settlement_requests` names exactly one of `credit_request_id` and `grant_journal_id`. The deferred check wants the grant to be a promotion's, of the same
  wallet, and the `clawback` journal to take from the lot of that grant. There is no foreign key on `grant_journal_id`: the check reads it at COMMIT.
- `wallet.credit-taken-back.v1` (`{ takeBackId }`) is published for **every** take-back. A reader asks the wallet for the facts with
  `WalletSettlementFacade.takenBack` (system only). Two readers: promotions, which writes the take-back on its credit and gives a seller's money back
  (docs/modules/promotions/notes.md), and notifications.
- `wallet.admin-credit-taken-back.v1` stays for an admin's credit only: Net revenue subtracts it from what admins gave. It is the second event of its take-back (version 2).
- The email `notifications.credit-taken-back` (owner approved the text on 30 Dec 2026) says what was taken, what is left and how to ask a person to look again. Never the
  reason, the ticket or the admin. Wrong credit of an admin included. This was the condition for `spendAtCheckout`. Take-backs made before this release get no email.

**Release**: migrations `20261225194700` and `20261225194710`, every worker, every API node, then the panel. An older worker has no subscriber for the new event. **Before going back**: stop new take-backs, then decide every
pending take-back and drain `wallet.outbox`. `SELECT count(*) FROM promotions.credit_clawbacks WHERE take_back_id IS NOT NULL` must be 0: the older worker cannot
read such a row, so a later refund of that credit would fail for ever. When it is not 0, do not go back; fix forward. `down.sql` of both refuses then too.

## Month end reads (accounting 3.2, 2026-12-30)

`WalletFacade` gives `reporting` the store credit of one month: what is owed to buyers at the start and the end, and every change by day and
kind. Journals are read in pages by id, once a month, so there is no index for it. No customer is in the answer. The package itself:
docs/modules/reporting/notes.md, "Month end package".

## The store credit dialogs move the focus in the step that shows the change (2026-12-30)

`request-waits.tsx` and the store credit dialogs moved the focus to their answer in a later effect, so for a moment the admin had
none (the pressed button was gone), and a test on a busy machine read the page in that moment. They now use `useLayoutEffect`.
