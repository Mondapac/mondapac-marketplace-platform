# commission-payouts: build notes (speed mode)

What is built so far and the rules it keeps. Under speed mode there is no separate G2 design for
these slices; the brief (`brief.md`) and the data design (`docs/design/data/commission-payouts.md`)
stay the long-term target.

## Seller ledger (`commission_payouts.ledger_entries`)

Insert-only (a trigger refuses UPDATE, DELETE and TRUNCATE for every role; the application role
holds only SELECT and INSERT). One row per money fact of a seller, with a non-negative `amount` in
minor units; the kind gives the direction. `market_id` and `tenant_id` are on every row.

| Kind                | Direction | Line | Source     | Written by                                                     |
| ------------------- | --------- | ---- | ---------- | -------------------------------------------------------------- |
| `sale`              | credit    | yes  | none       | paid seller order (package 5)                                  |
| `shipping`          | credit    | no   | none       | paid seller order, non-zero fee that is the seller's (see below) |
| `commission`        | debit     | yes  | none       | paid seller order; carries `rate_bps` and `base_amount`        |
| `refund-sale`       | debit     | yes  | refund id  | succeeded refund the seller bears (package 6a)                 |
| `refund-shipping`   | debit     | no   | refund id  | same, for a shipping part                                      |
| `refund-commission` | credit    | yes  | refund id  | same; carries the original `rate_bps` and the base reversed    |
| `dispute-debit`     | debit     | no   | dispute id | an admin's dispute decision: the seller repays (package 8b)      |
| `dispute-reinstate` | credit    | no   | dispute id | the reversal of that decision after a reinstatement            |
| `seller-points`     | debit     | no   | charge id  | extra points a seller pays for (ADR-0081; closed)              |
| `seller-points-tax` | debit     | no   | charge id  | the tax on top; carries the tax rate and the charge            |
| `refund-seller-points`, `refund-seller-points-tax` | credit | no | charge id | what a later refund gives back of both |

When the platform's carrier delivers (the seller order has a frozen delivery quote), the platform pays
the carrier, so the delivery fee is not the seller's: ordering sends `shipping` 0 and no `shipping` row
is written, also for free delivery. The stored quote decides, never the method's name. A refund goes
by the stored row: with a `shipping` row (an order paid before 24 Dec 2026) the fee is reversed; with
none, a carrier order reverses only its goods, and any other order is refused as inconsistent.

Balance = sales + shipping − commission − refunded sales − refunded shipping + refunded
commission − dispute debits + dispute reinstated − seller cashback − commission tax + refunded
commission tax (the last two: "Tax on the commission" below) − seller points − tax on them, each less what was returned. It may be negative. The seller and admin ledger
endpoints return these totals beside the rows.

The unique key is `(market_id, seller_order_id, kind, order_line_id, source_id)` NULLS NOT
DISTINCT. Several partial refunds of one line each get their own rows (their own `source_id`), and
a replay of the same refund conflicts and writes nothing (`INSERT ... ON CONFLICT DO NOTHING`).

## Refund reversals (package 6a)

- Admin refunds live in `ordering` (`ordering.refunds`). The admin names who bears the loss:
  `lossBearer` `seller` (default) or `platform`; `platform` needs `lossReasonCode` (`platform-error`,
  `carrier-loss`, `seller-unrecoverable`, `fraud-loss`, `goodwill`, `other`), `seller` takes none.
  Both are stored on the refund and in its audit entry.
- The worker job `ordering.record-refund-ledger` takes succeeded refunds not yet recorded, only
  once the seller order's paid facts are in the ledger (otherwise the refund waits), and calls
  `COMMISSION_PAYOUTS_FACADE.recordRefund` with ids and numbers only (refund, seller order, per
  line the units before and now, the shipping charge refunded before and after). A refusal is
  counted on the refund (`ledger_attempts`); at 5 it is reported once. The refund is marked
  (`ledger_recorded_at`) when the ledger wrote it, had already, or had nothing to write.
- `platform` bears the loss: nothing is posted, the seller keeps its full share (owner decision
  Q-O2). `seller`: per refunded line a `refund-sale` and a `refund-commission` row, and for a
  shipping part a `refund-shipping` row.
- Every amount comes from the stored ledger rows of the seller order, never from a price or a
  rate. Cumulative proportional reversal (`domain/reversal.ts`):
  `reversed(u) = round_half_up(rowAmount × u / lineQuantity)`, and a refund posts
  `reversed(unitsBefore + units) − reversed(unitsBefore)`. Refunding every unit over any sequence
  of partial refunds therefore reverses exactly the original row, in whatever order they are
  posted. The shipping row is reversed the same way over the shipping charge the customer paid.
  Sale and shipping rows keep the basis they were written in (a tax-inclusive line is reversed
  inclusive, an exclusive one exclusive). A share that rounds to zero writes no `refund-sale` or
  `refund-shipping` row; a `refund-commission` of 0 is still written.

`base_amount` on a `refund-commission` row is **informational**: when a commission share and its base round independently, the base can come out below the commission, and the ledger raises it to the commission so the row still satisfies `amount <= base_amount`. The bases of one line's reversals may therefore sum to slightly more than the original base. Never sum it, and never use it as the tax base of a reversal: tax is reversed from the originals, not from this column.

The ledger step also caps itself: the `refund-*` rows of other refunds plus this one never exceed the stored `sale`, `commission` or `shipping` row, and a refunded line with no stored rows is refused; both answer `commission-payouts.ledger-inconsistent` and write nothing. The shipping position (`shipping_before`) is stored on the refund when it is written, like `units_before`.

## Package 6d: the seller payout run

Design: G2 section 3.6 (state machine), 4.5 to 4.7 (planning, gate, run), 11 (reconciliation).

**Jobs** (one pass per hosted Market, rule `system`)

- `commission-payouts.payout-run`, every 15 minutes. Revalidates the payouts that wait
  (AWAITING_APPROVAL, APPROVED), then evaluates the sellers whose slot is due (at most 5 batches of
  100). Each write unit locks the seller's cursor first and plans again from the committed state.
  Each payout that becomes INSTRUCTING is sent right after its unit commits, after one more
  `access.eligible` check (4.7 step 5); anything but a clear yes fences the key and closes the
  payout as NOT_SENT `payout-unwound` (no quarantine, nothing was sent).
- `commission-payouts.reconcile-instructions`, every 5 minutes. Asks payments by key. A key payments
  never saw is sent by this job after the same re-check. After twice the send lease the key is
  fenced (`abandonTransfer`); after 15 minutes it is asked once more and closed as NOT_SENT.
- `commission-payouts.check-money`, every hour, one night's work: compares the books with Stripe day by
  day, stores the differences, alerts, and holds the payouts of a seller whose transfer differs. It
  corrects nothing (design 4.9a; accounting 1.3). After Stripe it compares our own books: payouts with the
  ledger and the journal, store credit with `wallet`'s book, commission rewards with their entries (4.9b).
- Consumer of `payments.transfer-changed.v1`: a trigger only; the payout follows the state read by key.

**Routes**

- Admin (`commission-payouts/admin/payouts`): list, view, and `POST :payoutId/approve` (protected,
  step-up, echoes the transfer amount; approval binds the amount).
- Seller (`commission-payouts/seller`): `payouts/next`, `payouts`, `payout-holds`. The seller id comes
  from the session only.
- The seller's `payouts` list and its `payouts/export` (super list 33) use the payout day (`slotAt`)
  as their one date, per `list33-earnings-date-decision`: default sort slot desc (ties by payout id),
  `from`/`to` compare `slotAt`, the Previous/Next cursor names its sort (`slot.<ms>.<id>` or
  `created.<ms>.<id>`; another sort's cursor is refused), and the file's base date column is
  "Payout on", written with the rest of its dates in the store's zone with its offset (UTC while the
  store has no zone; `commission-payouts.unavailable` when the zone cannot be read). The admin list
  keeps the creation instant.

**Rules worth knowing**

- One live payout per seller (partial unique index). One unfreed item per seller order.
- An APPROVED payout is planned again before it is instructed and voided when a hold, a lower
  seller order, a failed check or a different transfer amount (receivable grew) is found.
- Reconcile and the transfer-changed consumer settle a payout only on a transfer of its own amount
  and currency; any other record under the key raises PayoutAlert `transfer-unmatched` and changes
  nothing.
- An error at one seller does not stop the run: PayoutAlert `run-failed`, the count `failed` in the
  run's log line, and another look an hour later (design 4.7). The reconcile job does the same per
  payout: `reconcile-failed`, the count `errors`, asked again in the next pass.
- `PayoutRepository.position` reads a seller's items and payouts apart. Never read many items with
  their payout as a relation: Prisma sends the four key columns of every item and refuses the query
  from 10,922 items on (P2029).
- `idempotency.key-reused` is not a definite refusal: the payout stays INSTRUCTING and a PayoutAlert
  is raised.
- Dispute holds and decisions take the affected sellers' cursor locks first (sellerId order).
- The table guards: `instructing_at` and `abandoned_at` are written once, the transfer id only with
  instructing to instructed, and a payout can only be inserted as pending, awaiting-approval,
  instructing or settled-by-netting.
- Two prerequisites are read for every seller before anything is made or sent: see "The two payout
  prerequisites" below.

**Open items** (also in the pull request)

1. (closed, accounting 1.7) The owner's second factor and the business-id re-check are real: see
   "The two payout prerequisites" below.
2. (closed, accounting 0.4) `lastBankChangeAt` comes from payments; `bankChangeKnown` is false when
   payments does not answer or the admin may not see payout accounts.
3. Readiness shown to the seller comes from the cursor's last evaluation.
4. (accounting 1.2) Payable, in-transit, receivable and cash of payouts are posted in `payout_postings`.
   The daily check is accounting 1.3. Before live money.
5. No approval expiry.
6. (closed, accounting 0.4) A payout above `maxTransferAmount` goes in parts: see below.
7. (closed) Dispute decisions and holds now take the cursor lock.
8. (closed) A net increase after approval now voids the approved payout; after an item was taken
   (not approved) it is still ignored: the seller is paid less, never more.
9. (closed, accounting 1.2) A late transfer for a NOT_SENT payout is posted and kept back: see below.
10. NOT_SENT or VOIDED money is proposed again (by design); safe since 9 is closed.
11. Acting-as is tested on the helper and by the exact 401 in the e2e.
12. Access check uses `sellers.sellingEligibility` per seller instead of `accessStatesForPayout` +
    `PayoutAccessMapping` (not built); the batch "any anomaly drops the batch" rule is applied
    per payout, right before the send. Needs sign-off from Ali.
13. The run evaluates at most 500 sellers per tick; `listByState(..., 100)` reads oldest first, so a
    backlog above 100 delays newer payouts (liveness, not money).
14. Built since: `payout_state_history` (accounting 1.6, below).
15. The events `payout-instructed.v1` and `payout-status-changed.v1` (design 6.3) are not published.

## Payouts above the limit per transfer (accounting 0.4, 2026-12-26)

Design: `docs/design/domain/commission-payouts.md` 4.13. Code: `application/split-flow.ts` and the
split rules of `domain/payout.ts`. Migrations `20261225188310` and `20261225188320` (validation).

- A split is several payouts with one `split_id`; `payouts_split`, a deferred trigger, checks at COMMIT
  that the parts add up, carry one approval and go one after the other. `down.sql` refuses while a
  split payout or a permit exists.
- Lists show a queued part as `queued`; for the views and the seller's status an approved one counts as
  `queued-approved` (`domain/admin-payout-list.ts`): Sending for the admin, Planned for the seller. A
  queued part that is not approved shows under All only: its approval is on part 1.
- The approval is step-up bound to `<payoutId>:<total>:<reason|none>`; the use case checks it, not
  the route guard, because only the use case knows the total.
- Give `payments.transfer.permit-above-limit` to a role before the first order above the limit is
  approved: no role is seeded with it, and without it the approval answers 403
  `commission-payouts.payout.above-limit-not-allowed`.
- Deploy every API node and worker before the admin panel: the panel reads `split` and `parts`.
- An approval ends at the seller's next slot (accounting 1.6, below). Not in it: `FE-20261226-approval-names-bank-account`.

## The platform's balance before a payout run (accounting 1.1, 2026-12-27)

Design: `docs/design/domain/commission-payouts.md` 4.15. Code: `application/payout-funding.ts`, used by
`payout-run-flow.ts` (every 15 minutes) and `payout-reconcile-flow.ts`. Migration `20261225190700`.

- The queue is by slot, not by when a payout was made or approved. An automatic payout without money is
  not made; look at `payout_schedule_cursors.next_slot_at` in the past to see who waits.
- After an alert `balance-short`: the money is usually on its way (`pending`). Nothing has to be done by
  hand; the run pays when the balance is enough. If the pending amount does not cover it either, add money to the
  platform's Stripe balance.
- After `balance-unreadable`: check the Stripe key and Stripe's status. No payout is sent until it reads.
- Deploy every API node and worker before the admin panel. A worker of the old version sends without
  the check; Stripe's refusal is then the guard, as before.
- A payout that waits for money gives the seller no reason, only "planned".
- The notice names a transfer permitted above the limit that waits and what must be added (2026-12-31, migration 20261225197700):
  smaller payouts pass it for as long as money is short. Deploy the workers first, else the amounts stay empty.

## The history of a payout, and when an approval ends (accounting 1.6, 2026-12-27)

Design: `docs/design/domain/commission-payouts.md` 4.16, data 3.7. Migration `20261225190800`.

- An approved payout that was not sent by the seller's next slot (at least 24 hours later) is
  cancelled (`voided.approval-expired`) and planned again; somebody has to approve it again. When many end at once,
  look at the Stripe balance first (above): they waited for money.
- The first run after the deploy ends every approval that is already that old.
- A seller for whom a payout was given up as not sent is asked about again before every payment. When its
  transfer went out after all and is not posted, nothing is sent and `transfer-unmatched` comes every day:
  look for the event `payments.transfer-changed.v1` that did not get through.
- Before live payouts open: `FE-20261227-reconcile-first-call-fenced-check`.
- The history is written by triggers. Nothing in the code writes it, and the application may not.
- Run the migration while no payout run is due: payout writes wait for the backfill.
- Deploy every API node and worker before the admin panel: the panel reads `history`.

## Late transfers and the journal of payout money (accounting 1.2, 2026-12-27)

Rules: docs/design/domain/commission-payouts.md 4.11a; table: docs/design/data/commission-payouts.md 3.3a.

- **Release:** run the migration while no payout run is due (it holds payout writes; 34.6 s for 500,000 payouts), then
  every API and worker node, then the admin panel. The panel reads `lateTransfer`, which an older API does not send.
- **Gates before live payouts to sellers:** every node on this version; a posted way to pay out a seller's credit
  (met 2026-12-30, see "Money the platform owes a seller");
  the nightly check of accounting 1.3; dead-lettered `payments.transfer-changed.v1` events replayed, never dropped; the
  account change asked about again before a late transfer is netted (met 2026-12-31).
- **Alerts:** `transfer-after-abandon` (a late transfer was posted) and `seller-owed` (payouts kept back more than the
  seller owes). They name the seller, not the payout: FE-20261227-payout-alert-names-payout.
- A hold for a changed payout account is released by an admin on the seller's payouts, like any other hold.

## Money the platform owes a seller (2026-12-30)

Rules: docs/design/domain/commission-payouts.md 4.22. No switch: the payout run does it.

- **Release:** the two migrations (194100 changes the CHECKs, 194110 validates them), then every API and worker node,
  then the panels. **No payout run may be due until all nodes are new:** an older node takes money given back for a debt. An older panel shows a given-back amount as a negative "kept back".
- **After the release** the first payout of a seller who is owed such money is larger than the orders in it. It waits
  for approval like any other payout of that seller.
- **Rollback:** the down migration refuses once any payout with `netted_minor` below zero is stored, also a waiting or
  cancelled one. Do not run payouts on an older version then; go forward instead.

## The nightly comparison with Stripe (accounting 1.3, 2026-12-27)

Rules: docs/design/domain/commission-payouts.md 4.9a and docs/design/domain/payments.md 4.13; tables:
docs/design/data/commission-payouts.md 3.3b.

- **Release: the first night looks 31 days back and can place holds.** An old difference in a seller's transfer
  holds every payout of that seller, also approved ones not sent yet, until an admin releases the hold. Tell the
  people who approve payouts before the job runs on a server, and look at the alerts the morning after.
- **Release:** migration 20261225191250 fails when two transfer rows name the same Stripe transfer. That is a fault in
  the books to look at, never rows to delete.
- The API and worker nodes can be released in any order. Without a test key every check is "not run" and an admin is
  told once a night.

## The page Money checks (accounting 1.4, 2026-12-27)

Rules: docs/design/domain/commission-payouts.md 4.9b; tables: docs/design/data/commission-payouts.md 3.3c.

- Routes (`commission-payouts/admin/money-checks`): the checks, `differences` (super list), `differences/export`,
  `differences/:id` and `POST differences/:id/close` (protected key, two-step code, audited).
- **Release: update all workers together.** A worker of accounting 1.3 does not know the book checks and would look
  for their differences at Stripe.
- **Release:** neither key is in a role. Give `commission-payouts.money-check.view` to the people who watch the money,
  and `.close` to the few who may say that a cause is known.
- The first night reads whole books and can find old differences. They hold nobody.

## One seller's own commission rate with a start day (commission settings PR 5, 2026-12-27)

Rules: docs/design/domain/commission-payouts.md 4.18; tables: docs/design/data/commission-payouts.md 3.18.

- **Before the migration:** decide every open System request of the kind `commission-payouts.commission-rate`, and check on
  the System requests page that the count of open ones is 0. After it such a
  request can only be approved: what it changed has no version to take back.
- **Release:** migration `20261225191100`, then every API and worker node, then the admin panel. Between the first two a node of
  the release before cannot save a seller's rate (the save fails) and reads the rates of before, which are still right:
  schedule no own rate until every node is new (an old worker also drops the admin notice about one).
  A node of before reads payout terms by their own setting names only, so the new rows do not reach them. From the first change on, only roll forward.
- `PUT` and `DELETE commission-payouts/admin/sellers/:id/commission-rate` are gone; the panel of before cannot change a rate.
- `COMMISSION_PAYOUTS_OWN_RATES_FACADE` answers which sellers have an own rate now, for the Sellers list.

## Review in System requests (Admin Inbox, area money)

A change of one seller's payout terms or commission rate (domain 4.17, 4.18) opens a System request in the same unit
where the Market reviews area money (on by default, high risk); the reason of the change is its note. A
rejected or withdrawn one is taken back by `SellerSettingReverter` (application/money-reverters.ts), one for each group.
Both reverters answer the request's impact count (detail page) as one seller, the subject.

## Seller cashback (customers phase 4c-1, 2026-11-17)

New ledger kind `cashback-seller` (a debit, per seller order, no line, source = the promotion
credit id, amount > 0), written by `commission-payouts.record-seller-cashback` (system) when
promotions credits a seller-funded cashback. The seller order must be in the ledger and belong to
that seller (`ledger-inconsistent` otherwise). Totals gain `sellerCashback`, subtracted from the
balance. The cashback must not exceed the seller order's sales and must name its order.
`commission-payouts.seller-order-payout-anchor` (system) answers the eligibility anchor of a seller
order the ledger holds, for promotions' waiting cashback, with whether an active payout hold covers
it (`PayoutHoldRepository.hasActiveCovering`) and whether a chargeback took its money. Migration
`20261117100000_ledger_seller_cashback` widens the kind, source and line
CHECKs; `down.sql` refuses while such rows exist.
`commission-payouts.record-seller-cashback-return` (system, customers phase 4c-2) records a
`refund-cashback-seller` credit when a refund claws a seller-funded cashback back from the
customer: it needs that credit's `cashback-seller` row for the same seller and order, and all
returns together never exceed it. The anchor's `disputeLost` also counts any dispute decision on the
seller order (Hassan L-6), so a chargeback the platform bore still cancels the cashback. Migration
`20261117150001_ledger_seller_cashback_return`; `down.sql` refuses while such rows exist.

## Saved filters (super list phase 4, PR10)

The admin Payouts list (`admin.commission-payouts.payouts`, key `commission-payouts.payout.view`),
the Money checks list (`admin.commission-payouts.money-differences`, key
`commission-payouts.money-check.view`, accounting 1.4) and the admin Disputes list (`admin.commission-payouts.disputes`, key
`commission-payouts.dispute.view`) have saved filters through `lists`
(`application/saved-filters/list-definitions.ts`). Sharing one with every admin needs the new
unprotected key `commission-payouts.saved-filter.share`; no role is seeded with it. The seller
Payouts list (33) joins when `lists` has the seller routes. See docs/modules/lists/notes.md.

Accounting PR 0.1 (26 Dec 2026) put them in the admin panel. Both admin lists now keep the words of
their filter panel (`closedListPayloadParser`): dates as relative presets (`created`, `opened`,
`evidenceDue`), amounts as whole-unit steps; search text and the seller of a link are never saved.
No default role gets the share key (Ali, CTO): none that may see payouts exists, and Viewer only
reads. The Platform Administrator holds it; others get it in a custom role with the view key.

## Ledger posting event (dashboards upgrade phase 3, PR 11)

`commission-payouts.ledger-recorded.v1` (aggregate `ledger-posting`, a fresh id, version 1) is
written in the unit of each posting that inserted rows: a paid seller order (`cause: paid`), a
seller-borne refund's reversal (`refund`, `sourceId` the refund), a seller-funded cashback
(`cashback`, the promotions credit) and its return (`cashback-return`, the clawback). A replay
that inserts nothing, and a platform-borne refund, publish nothing. Ids and the cause only: no
amount, rate or line. `reporting` will subscribe to it for net revenue and the take rate
(phase 5) and read the posted rows back through the facade.

`commission-payouts.seller-order-dispute-decided.v1` (net revenue PR 2.2; aggregate `dispute-decision`,
the decision's id, version 1) is written in the unit of every dispute decision, also "platform bears
it", which posts nothing. Payload: `decisionId`, `disputeId`, `orderId`, `sellerOrderId`; no bearer, no
amount. A `dispute-debit` or `dispute-reinstate` row still publishes no `ledger-recorded`.

## Commission base of GST-free lines (fix, 2026-11-24)

The ledger took the Market's provisional tax rate (AU 10 %) out of every tax-inclusive line, so a
GST-free product (rate 0) had its base cut by 1/11 and the platform charged less commission than
the approved rule (15 % of the price after the seller's discount share, without GST, never on
shipping). A $15.90 GST-free line posted $2.17 instead of $2.39.

- One rule: `lineCommission` and `lineTaxBps` in `domain/commission.ts`, exported through the
  contracts, give the base, the commission and what the seller receives for a line.
- `PaidLine.taxRateBps` carries the rate `tax` froze on the order line at placement (by the
  product's tax category). The base takes out that rate; only a line with no frozen rate (placed
  before ADR-0039) falls back to `provisionalTaxRateBps`.
- What the seller receives is the line amount less the commission. On a tax-inclusive line it still
  holds the line's GST, which the seller owes to the tax office.
- Rows already posted stay as they are (the ledger is insert-only). The owner decides whether past
  orders get corrective rows; `scripts/db/reports/gst-free-commission-impact.sql` (read only)
  shows the under-charged commission per seller and how much of it is in payouts already sent.
- Not in this change (future-enhancements register): GST on the platform's commission, and lines
  without a frozen rate.
- PR 3 (promotions preview): `ownCommissionOn` requires `taxRateBps` (0..5000), which the caller read on
  the server (the Offer's category rate from tax `categoryRates`); there is no provisional fallback in a
  preview. It applies `lineCommission` and answers `taxRateBps` and `sellerReceives`.

## What a seller sees of a dispute (seller panel upgrade 0.4, 2026-12-24)

The first rule (package 8b, D8) told a seller only that an order is held. Condition R20 of the
seller panel upgrade's review changes that privacy decision on purpose, and only this far:

- **A reason category** from our own closed list, `SELLER_DISPUTE_REASONS` in
  `domain/seller-dispute.ts`: `not-received`, `not-as-described`, `payment-not-recognised`,
  `refund-not-received`, `charged-twice`, `other`. A code with no category of its own, or an unknown
  one, is `other`; it is never guessed.
- **The seller's own deadline**, a number of whole days (the lead days: an admin's setting since commission
  settings PR 4, 1 to 14; it starts from the Market file, AU 3, ZZ fixture 2) before the bank's date: the last second of that
  day in the seller's own zone (ADR-0005), so it is always earlier than the bank's and does not
  carry its time of day.
- **Never** the bank's reason code, text or date, a provider id, or buyer data.

How it works:

- `GET commission-payouts/seller/disputes` answers `reasonCategory` and `sellerDeadline`. Both are
  null once the dispute no longer holds the order, and for a member without
  `commission-payouts.earnings.view` (as `recoveredAmount`). The deadline is also null unless the
  case is in `needs-response` with a bank date, and in a Market without commission settings.
- The seller task `commission-payouts.dispute-reply-needed` used the bank's date as its deadline, so
  "Due in 6h" on the seller dashboard told it. It now counts overdue and answers `oldestAt` by the
  seller's own deadline. The admin queues keep the bank's date.
- The zone comes from `sellers` outside the unit. Missing, provisional or unreadable reads as UTC,
  as the panel's own times do.
- When the bank leaves less time than the lead days, the seller's deadline is over from the start.
  The panel then says so and still asks for contact.
- A dispute keeps the lead days in force when it was opened (`dispute_cases.seller_lead_days`), so a
  change moves no date a seller was given.
- The seller panel and its notice of a change do not name the number. A person who knows it can work out
  the bank's day (not its time) from the seller's deadline; this is accepted for our own staff.

In the seller panel the task reads "Disputed payments to contact us about" and opens the Disputed
orders card on Earnings; the card and the order page's notice show the category, the deadline and
"Contact us", a mail to the support address. There is no reply in the panel.

Later (future-enhancements register): the reply with evidence inside the panel (phase 5,
`FE-20261224-seller-dispute-reply-in-panel`), lead days that every case has
(`FE-20261227-dispute-lead-days-not-null`), and on the Earnings card the order's MP reference
and a hint per reason (`FE-20261224-seller-dispute-card-reference-and-examples`).

## What a shop sold and keeps (marketing plan PR 3.5, 2026-12-25)

`COMMISSION_PAYOUTS_RELEASED_SALES_FACADE.releasedSales` (use case `commission-payouts.released-sales`,
rule `system`) sums a shop's goods delivered in a time, less the refunds the shop bore, for marketing's shop referral.
Only seller orders whose hold time is over and that no hold covers count; one a chargeback took is
left out, also when a later decision gave it back. A refund the platform paid for has no ledger row,
so its sale still counts. `waiting` says that something delivered in that time may still be added. Delivery fees and
commission are never part of it.

## Commission rewards (marketing plan PR 3.6, ADR-0067, 2026-12-25)

A shop that brought another shop, or was brought, pays less commission: a lower rate for some months
(with or without a limit), or an amount off. `domain/commission-reward.ts` has the one rule, used by the
quote and by the hold. Nothing grants a reward yet; marketing's second pull request of 3.6 does.

- `COMMISSION_PAYOUTS_REWARDS_FACADE`, no route: `grantCommissionRewards` and `closeCommissionRewards` (rule
  `system`, audited), `holdCommissionRewards` (the signed-in customer at checkout only, never acting-as),
  `staleRewardHolds` and `settleRewardHolds` (rule `system`, ordering's sweep).
- `commissionRates` answers what a shop may use now (`rewards`). It is for checkout's sums, never for the
  buyer.
- **The tax key.** The adviser topic `commission` (docs/modules/tax/notes.md, "The tax adviser's
  answers"): closed means nothing is given, quoted or held. It is not asked when a held reward is used, released or returned, nor to close a source.
- **Paid.** The hold becomes `USED` in the ledger's own unit. If the line's commission is less than what was
  held, the rest goes back, so a reward never stops a seller order from reaching the ledger.
- **Cancelled.** `ordering.order-cancelled.v1` gives the hold back once; ordering's 15-minute sweep is the
  net, also for a hold that came after the ledger.
- **Refunded.** A refund the seller bears returns the same cumulative share as the ledger's rows, the last
  used reward first. A platform refund and a lost dispute return nothing.
- **Cost.** `commissionRewardCost` of the reporting facade answers the admin's Marketing cost card: totals of
  a window (at most 400 days), less every later return, by the key `commission-payouts.settlement.view`. It is
  the one read of that facade that is not rule `system`. Served by the partial index of migration 20261225185500.
- **The lower rates of one shop follow each other.** A second one starts when the first ends, by date, also
  when the first ran out of its limit earlier. Two grants from different sources at the same moment: each
  first takes the shop's advisory lock (`commission-payouts.lock-seller-rewards`, class 1715), so the second
  reads the end of the first and starts there. The EXCLUDE constraint is the backstop.
- The seller ledger answers and exports `rewardAmount` ("Reward"); the admin ledger list has it as an
  optional column.

## Tax on the commission: the readers (tax section PR 3.3, ADR-0073 decisions 7 and 11, 2026-12-25)

The ledger can hold the tax on Mondapac's commission: `commission-tax` (a debit) and `refund-commission-tax`
(a credit), at most one per commission row, with the tax rate and the commission it applies to. $100.00 of
sales without GST: $15.00 commission and $1.50 tax, $16.50 taken.

- **Who writes them.** `ledger-flow.ts` alone, beside the commission (below). `test/contracts/commission-tax-written-once.contract.spec.ts`
  holds the one insert, the writer and the files that may name the kinds.
- **Balance** = the old formula − `commissionTax` + `refundedCommissionTax` (new fields of the ledger's
  `totals`, `'0'` today). Net per seller order, payouts, the dispute cap (`sellerShareOf`), the lists, the
  filters, the export and both panels follow. The panels show the two tiles only once there is such a row,
  and read an answer without the fields as 0.
- **Reporting** gets both kinds through `LEDGER_REPORT_KINDS`: they lower a seller's net earnings and never
  touch Mondapac's net revenue or the readiness check.
- The database checks neither amount = base × rate nor that a tax row stands beside its commission: the domain keeps both.
- **Release:** migrations, then every API and worker node, then both panels. All of them run this version
  before 3.4 writes the first row; after that row nobody goes back to a version before 3.3 (it would skip the
  kind and pay the seller too much), and the down of the migration refuses.

## Tax on the commission: the writer (tax section PR 3.4, ADR-0073 note of 2026-12-27)

- The order's frozen terms come with the paid facts (`PaidSellerOrder.commissionTax`; null: no tax, for good). Today's status, topics,
  rate and rule are never read here.
- Every `commission` row gets its `commission-tax` row in the same posting, after rewards, also at 0. On top: the
  commission stays and the tax is added. Included: the two rows add up to the commission that would have been taken.
- A refund writes `refund-commission-tax` beside `refund-commission`, cumulatively from the stored row, so the parts add up to the
  original to the last cent. The base of a row is never under its amount (the CHECK): a commission of 0.00 keeps 0.
- `ownCommissionsOn` (up to 100 amounts, one reading) and `ownCommissionOn` add the tax in force now to a preview; when it cannot be
  read they answer `commission-payouts.rate-unavailable`.
- **Release:** migrations, then every API and worker node, then both panels. Record Mondapac's registration only after every node runs
  this version: an older one posts an order with frozen terms without its tax rows, and nothing adds them later.

## Extra points a seller pays for (marketing plan PR 6.8, ADR-0081, 2026-12-26)

`recordSellerPoints` of the facade (rule `system`, loyalty only) debits a seller order for the extra points its shop gave,
or credits a part of it back. **Nothing calls it with real points yet**: the gate in `loyalty` is closed.

- One charge a seller order, at most its sales; returns up to what was charged. Anything else is
  `ledger-inconsistent` and writes nothing. Under the seller's cursor lock, once per `entryId`.
- The tax is rounded half up on the charge. A return gives back the charge's tax less the tax on what is left, so a full
  return ends at zero. No tax row when it is zero.
- A debit that comes after the payout of its order lowers the next payout, as a refund does.
- The cap of what a dispute can take back (`sellerShareOf`) leaves the charge out, as it does the seller cashback.
- `totals` of the ledger has `sellerPoints` and `sellerPointsTax`, each less what was returned. The panels show the two
  tiles only once there is such a row.
- No `ledger-recorded` event: reporting does not know the kinds (FE-20261226-shop-points-in-reports).

## Payouts to approve in the dashboard's work queue (dashboard added cards PR 1, 2026-12-25)

`commission-payouts.count-payouts-to-approve` (`commission-payouts.payout.view`, platform admins
only) counts the payouts in `awaiting-approval`, overdue once planned more than the queue's age
limit ago, through `CommissionPayoutsWorkQueueFacade.payoutsToApprove`. Definition: dashboard notes.

## Money to sellers for the dashboard (dashboard plan PR 3, 2026-12-25)

`commission-payouts.view-money-to-sellers` (key `commission-payouts.payout.view`, platform admins only) gives totals:
on their way, paid in the last 7 days, and the next payout run. Meaning and limits: docs/modules/dashboard/notes.md,
"Money to sellers and Next 7 days". "Paid in" uses `state_changed_at`, which is right only because `paid` is final:
a new state after `paid` must keep the moment of payment somewhere else first.

## A seller closed for buying is still paid (ADR-0073 decision 3.2; tax section PR 0.6, 2026-12-26)

`SellersSellerPayoutAccess.eligible` reads `approved` of `sellingEligibility`, not `eligible`: a seller whose GST status closes it
for buying keeps getting the money of the orders it has. Suspension, a missing number and a claim conflict still stop a payout.

## Order references and admin names on the admin pages (accounting PR 0.2, 2026-12-26)

The payout page, the Disputes list, its export and the case page name an order by its reference (`MP-7K3D-9QXA`, a
seller's part `MP-7K3D-9QXA-2`) and an admin by the display name.

- **Order references** come from ordering through the port `OrderLabels`. Ordering imports this module, so
  `CommissionPayoutsDisputesModule` binds the port at start, as with payments. The read runs as the admin
  (`ordering.order.view`), outside this module's unit of work, in calls of at most 500 ids. A missing key or a failed
  read gives no references: the fields are null and the panel shows the short id. Reading a page never fails for it.
- **A search by reference** is the opposite and fails closed: see
  docs/design/domain/commission-payouts-admin-disputes-list.md.
- **Admin names** (`approvedByName`, `decidedByName`) come from identity's `changeActors`, 100 accounts a call; an account
  without a name is null.
- **Logs** name neither references, search text nor names.
- **Release:** API before the admin panel. The other way round the new panel reads missing fields.

## Speed of the accounting lists (accounting 0.6, 2026-12-26)

Every accounting list, badge and payout-run read was measured on large synthetic data. One index was
added, `dispute_cases (market_id, order_id)`: the seller filter, the store search and the order search
of the Disputes list use it. The numbers, the indexes not added and the size at which to measure again:
docs/design/data/commission-payouts.md 6.3.

## The Market-wide Ledger page (accounting PR 2.3, 2026-12-27)

`GET commission-payouts/admin/ledger` and `/export` list the ledger rows of every seller of a Market (key
`commission-payouts.settlement.view`). Two reads; no route changes or deletes a row. Code: `application/market-ledger-flow.ts`,
`infrastructure/prisma-market-ledger.reader.ts`; panel `apps/admin/src/ledger`.

- **Bounded or not.** With `from` and `to` at most 31 days apart, `sellerId` or `q`, the list has page numbers, every sort and
  every filter. Without one it is newest recorded first with Previous and Next, and only `side` may narrow it; anything else
  is refused with `needs-bound`. The panel knows the same rule (`market-ledger-query.ts`) and never sends such a query. Why
  31 days: docs/design/data/commission-payouts.md 6.3.
- **A new kind of row** must be added to `LEDGER_KINDS`. Until a node or a panel knows it, the row is still listed: its
  direction is null (never guessed), the panel shows "Unknown kind: ..." and the amount without a sign. A filter by side leaves it out.
- **Search.** A store name and an order reference are looked up before the read unit and fail closed. More than 200
  matching stores are refused (`too-broad`), not listed in part.
- **Export.** At most 10,000 rows, found by reading 10,001 ids and never by a count. The rows are read in chunks of 500.
- **Release:** the index of migration 20261225188910 first, then the API, then the admin panel.

## The two payout prerequisites (accounting 1.7, 2026-12-27; design 4.6 conditions 5 and 6)

`IdentitySellersPayoutPrerequisites` asks two restricted contracts, first the owner, then the business number:

- **Second factor** (`SELLER_OWNER_SECOND_FACTOR`, identity): every active owner has an active, verified account
  of that Market with an ACTIVE factor. No owner found is a no.
- **Business number** (`SELLER_BUSINESS_RECHECK`, sellers): the register said "active" about the number of the
  APPROVED revision, at most two rounds of the monthly check ago (`2 x maxResultAgeDays`, never over 60 days).
  A stored definite negative is a no at any age. It reads stored answers only and never calls the register.

| Answer | What the run does |
| --- | --- |
| Both yes | Goes on |
| A clear no | Holds the seller (`second-factor-required`, `business-id-recheck`); voids an approved payout that was not sent |
| A refused call or no answer about the seller | Skips the seller, error log `commission-payouts.prerequisites-unavailable`; an approved payout stays |
| A read that throws, a corrupt row | The same, and PayoutAlert `run-failed` |
| The Market has no register | Holds with a live Stripe key; goes on with a test key, where no money moves |

- With a live Stripe key a third check comes first: Mondapac's own tax status must be known (`OwnTaxStatusPrerequisite`,
  ADR-0073 decision 6.3); else the seller is skipped. The wiring of all three is tested together.
- Before all of them, real payouts must be open at all (`LIVE_SELLER_PAYOUTS_OPEN`, ADR-0086): today a live run answers
  `not-open` for every seller, sends and voids nothing and logs no error. The seller's next payout says `payouts-not-open`, without a day;
  a reason the seller can put right comes first. It is worked out on every read and is never on a cursor.
- When a clear no voids an approved payout, the reason is kept on the seller's cursor: a seller does not see a voided
  payout, so the next payout says what to do.
- A register answer dated more than five minutes ahead of now does not count.
- The checks are real with a test key as well: on a test stack the owner needs two-step sign-in to be paid.
- They are not repeated between the instruction and the send of the same run, nor by the reconcile's first send.
- A difference in the business name does not hold a payout: a person judged it at the approval.
- **Before live payouts in Australia:** the register adapter (`registerLookup.adapter` is `none` in
  `config/markets/AU.json`), its key, and the monthly check (tax PR 1.2, #2618). Without them every Australian
  seller is held with `business-id-recheck`. An admin's manual check of the register does not count.
- Deferred: FE-20261227-payout-name-mismatch-alert, FE-20261227-monthly-check-approved-number,
  FE-20261227-unavailable-sellers-queue, FE-20261227-payout-wait-after-factor-reset,
  FE-20261227-voided-payout-cursor-details.

## Links and menu counters of the accounting pages (accounting PR 0.3, 2026-12-27)

- **Stripe Dashboard link of a case.** `GET commission-payouts/admin/disputes/:id` answers `providerMode` (`test` or
  `live`), from the server's `STRIPE_MODE` (`PROVIDER_MODE`, the same rule as the payout prerequisites). The panel builds
  the link from it and never guesses. The key itself is never answered.
- **Menu counters** of Payouts, Disputes and Store credit come from the work queue's one read (dashboard notes).
- **Links open what they count:** `/disputes?view=needs-response&due=next-24-hours` and
  `/payout-accounts?status=restricted`. `due` takes the values of the panel's Evidence due filter.
- **One name:** the panel calls the page and the thing "Seller accounts" and "Seller account". The seller panel keeps
  "Payout account": there it is the seller's own.
- **Release:** API before the admin panel; without the field the panel opens the test Dashboard, as before.

## Payout terms as dated settings (commission settings PR 3, 2026-12-27)

Meaning: `docs/design/domain/commission-payouts.md` 4.17; tables: `docs/design/data/commission-payouts.md` 3.18; ADR-0077.

- **Before the migration:** decide every open request of the kind `commission-payouts.payout-terms` in System requests. One from
  before the dated terms can afterwards only be approved: a reject answers that the subject is gone.
- **During the migration:** no backup and no long report. It takes short exclusive locks, and gives up after its lock timeout
  instead of stopping checkout. After such a failure: `prisma migrate resolve --rolled-back 20261225191050_payout_terms_versions`, then deploy again.
- **After it, a step of its own:** make sure that no API or worker node of the release before is running. Only then release the admin
  panel, because its first change must meet new nodes only.
- **Release:** the migration, then every API and worker node, then the admin panel. Nobody changes payout terms until all of them run
  it: a node of the release before reads the Market file and the old table. Its own save of a seller's terms is refused by the
  database in between. From the first change on, only roll forward.
- **Hold days follow the order's day.** An order placed before the release is anchored with the first values, which are the ones it had.
- **Reading the hold days elsewhere:** through `PayoutTermsResolver.read(market, sellerId)` and `.holdDaysAt(order.createdAt)`, never from the
  Market file or `payout_terms_overrides`.

## A commission difference per category (commission settings PR 8, 2026-12-30)

Meaning: `docs/design/domain/commission-payouts.md` 4.21; tables: `docs/design/data/commission-payouts.md` 3.18.1; ADR-0077.

- **Release:** the migration, then every API and worker node, then both panels. Plan no difference until all of them run it: an older node would
  charge the general rate. From the first one on, only roll forward.
- **Migration:** it adds a column to `ordering.order_lines` and to `ledger_entries`, without a default, and gives up after 5 seconds of
  waiting for a lock. After such a failure: `prisma migrate resolve --rolled-back` with its name, then deploy again.
- **Reading a rate elsewhere:** always `rates` of the facade with the Offers. A rate per seller alone is not what a sale pays any more.
- **Moving a product or merging categories** changes its commission at once. Look at Commission by category before a large move.
- **Repaired here:** the use cases of a seller's own rate and terms and the announcements did not get the reader of the Market's commission from the module
  (`MARKET_COMMISSION_READER`), so they would have failed in the running API while their tests, with fakes, passed.

## Held money (accounting PR 2.2, 2026-12-27)

`GET commission-payouts/admin/held-money` and `/export` (key `commission-payouts.settlement.view`) list everything that
stops money on its way to a seller. Two kinds of rows: an active payout hold, and a seller whose schedule cursor holds a block
reason the last run wrote. No amount is stored: `PrismaHeldMoneyReader` works them out from the ledger as the payout run does.

- **Each order is counted in one row**, so rows add up: the oldest hold on the order, else the oldest hold over the
  seller, else the blocked seller. A hold whose money another row carries says so (`alsoStopped`).
- **A blocked seller** counts only what is due now (delivered and past its hold days) less what it owes; at 0 or less there is
  no row. A hold over a whole seller counts every open order, delivered or not, less what the seller owes (late transfers included), never below 0.
  A seller the run calls paused because of a hold has only the hold's row. `not-eligible` is left out: a suspension has its hold.
- **Since** is the placement of a hold, or the moment the oldest due order became payable.
- **Limits:** 5,000 holds and 5,000 blocked sellers are read, the rest is said (`capped`); an export then refuses.
  Filters, sort and pages run in memory, because the amount is not in the database.
- **The hold days are never worked out here.** They are in the eligibility anchor. The minimum comes from `PayoutTermsResolver`, in
  one place (`held-money-flow.ts`).
- **The state of the Stripe account** comes from payments through the port `PayoutAccountStates`, as the reading admin and outside
  the unit of work. Payments imports nothing of this module; the disputes binding sets the port. Without the key or on a
  fault the column is empty and the list stands.
- **Release** is the existing route, with a reason and a fresh two-step code. Nothing moves in bulk.
- **Export:** counts only in the audit row; a store name that a sheet would run as a formula is made inert.
- **Release order:** migration, every API and worker node, then the panel.

## Evidence pack, owner, notes and totals of disputes (accounting PR 3.1, 2026-12-27)

Design: docs/design/domain/commission-payouts.md 4.10; tables: docs/design/data/commission-payouts.md 3.20; page for admins:
apps/docs, "Payment disputes".

- **Keys:** `dispute.follow-up` and `dispute.evidence` are in no default role except the Platform Administrator's. Give them to the
  roles that work on disputes at release. The buyer's part of the pack also needs `ordering.order.view` and
  `identity.customer-account.view`.
- **Emails** are recorded from this release on. An order without a record shows "No record", never "No emails sent".
- **"Sent" means handed to the mail provider.** We do not know if an email arrived, and the pack says so.
- **A buyer's erasure during a case** destroys the notes and answers of that case. The owner of the platform decides whether an open
  dispute should delay the erasure.
- **Reminder:** a notice in the seller's panel only. An email needs a text the owner approved (FE-20261227-dispute-reminder-email).
- **Release:** migration, then every worker, then the API, then the panels. An older worker would drop the new reminder event, so the seller
  would hear nothing and the 24-hour wait would block a second one. The older panel ignores the new fields; the new panel shows
  "could not be loaded" on the new cards against an older API.

## Tax invoices for the commission (tax section PR 3.5, 2026-12-30; ADR-0073, note of that day; design 4.19, data 3.21)

- **Files.** `domain/commission-document.ts` (which rows go on which document), `application/commission-document-flow.ts` (issue),
  `commission-document-read-flow.ts` (read), `presentation/jobs/commission-document-jobs.ts` (two jobs, every minute).
- **API.** `GET commission-payouts/admin/payouts/:payoutId/invoice` (`payout.view` and `settlement.view`; the seller's name and number only with
  `sellers.business-details.view`, and each such read leaves the audit row of `sellers`) and the same under `seller`
  (`earnings.view`, own payouts). No invoice, another seller's and another Market's payout are one not-found.
- **Tasks.** `commission_invoice_tasks` is written when a payout is paid or settled by netting, `commission_return_tasks` when a refund returns
  commission; both by the unit that posts, also while the switch is off. A payout without taxed commission drops its task.
- **Watch** (log codes): `commission-payouts.issue-commission-invoices.issuer-missing` (Business details lack Mondapac's legal name or number: nothing is issued),
  `.failed` (one refusal, tried again after a longer wait) and `.stuck` (after five; once). The same for `issue-commission-notes`.
- **Release order:** migrations, every API and worker node, then the panels. Record Mondapac's registration only after every
  node runs this version: a node of the release before pays without writing a task, and that payout gets no invoice.
- **Going back:** the `down.sql` refuses once a task or a document exists.

## The accounting Overview (accounting PR 2.1, 2026-12-30)

Panel page `/accounting`, the first item under Accounting. Domain: docs/design/domain/commission-payouts.md 4.20; speed: docs/design/data/commission-payouts.md
6.3; page for admins: apps/docs, "Accounting overview".

- **Two new routes**, both read only: `owed-to-sellers` (`settlement.view`) and `open-disputes` (`dispute.view`). The rest of the page reads
  routes that were there: `payout-funding`, the work queue and the store credit summary. No new permission, no migration.
- **Each part needs the key of its own read** and is left out without it. The next payout run needs `payout.view` and `settlement.view`.
- **A failed read never shows as zero**, and "Nothing needs you right now" is said only when every queue was read.
- **The Stripe balance is the one of the last automatic check (every 15 minutes).** Older than 30 minutes, unreadable or never read: it is not shown and not compared.
- **The test of the total** (`test/db/commission-payouts-owed-to-sellers.db-spec.ts`) checks it seller by seller against the payout planner
  and Held money, for two Markets. A new ledger kind or payout state must keep it green.
- **Release:** every API node, then the panel. Against an older API two parts say they could not be loaded.

## Month end reads (accounting 3.2, 2026-12-30)

`contracts/month-end.contract.ts` gives `reporting` two reads for its month end package: the sellers' books of a month (ledger sums by kind,
payouts posted, balances at the start and the end) and the nightly money checks of the month with the sellers that have an open difference.
Both are system use cases, read only, for one Market and a closed window. The sums over the whole ledger take about 6 s at 2.5 million rows;
they run in the worker, a few times a month. The package itself: docs/modules/reporting/notes.md, "Month end package".

## The hold of a review without a payout account (lawyer's answer 8, 2026-12-30)

`commission-payouts.place-payout-review-hold` listens to `sellers.payout-account-notice-due.v1` and acts on the notice `review` only: a system hold
`admin-review` on the whole seller, `source_ref` = the case, once per case, and only while sellers says that the case is in review. An admin releases it by hand, nothing else does.
`isReleasableByHand` is now true for every system `admin-review` hold, also one of the money check or a late transfer; Held money does not yet show
which it is (FE-20261230-held-money-admin-review-source). The rule
that leads to it is off by default: docs/modules/sellers/notes.md, "Sellers without a payout account".

## The hold of a "this wasn't me" (HP-2, 2026-12-31)

`commission-payouts.place-payout-report-hold` listens to `payments.payout-account-change-reported.v1`: a system hold `admin-review` on the
whole seller, `source_ref` = the report, once per report. An admin releases it by hand; to settle the report in payments does not. The
subscription sits in `disputes-binding.module.ts`, because this module cannot import payments (payments reaches it through ordering).
