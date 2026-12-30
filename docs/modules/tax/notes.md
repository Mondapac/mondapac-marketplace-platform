# tax: notes

What the code does and what later slices rely on. The design is `docs/design/domain/tax.md`; rates
an admin sets are ADR-0039, amended by ADR-0073.

## Rate versions and the Tax rates page (tax section PR 0.3, ADR-0073 decision 1, 25 Dec 2026)

- A strategy of ADR-0039 is now a **version**: a rate for every tax category of the Market, for a
  delivery Mondapac books, for goods in no category and for Mondapac's commission. The commission's rate is
  frozen on an order for the tax on its commission (below). It has a start in the Market's zone (00:00 of a day, or "as soon as
  I schedule it" for a correction).
- States: a draft is edited or discarded; `schedule` and `cancel` (until one minute before the start:
  a decision commits a few seconds after its check, and no order may name a cancelled version) ask for a
  reason and a two-step code. The code is bound to `<version id>:<its number>`, so it works for that
  version as it was shown, once. From scheduling on nothing changes a row: a trigger, not only the code,
  refuses it, and the app role cannot truncate the table. "In force" and "ended" are worked out from the
  starts at the clock of the call; no job switches a rate.
- Before the first version starts, the built-in rates count. A category added to the Market file later
  takes its built-in rate until a version names it (`rates-in-force.ts`). **One exception**: under the
  strategy taken over by the migration it takes that strategy's own rate for a category it does not name
  (`unnamed_category_rate_bps`), because that is what the strategy charges today. So a full
  version must have started, not only be scheduled, before a tax category is added to the Market file.
- Every write of a Market first takes its row in `tax.rate_locks`. Scheduling also sends the id of the
  version it follows, as the admin saw it (`followsId`): when another version came in between, the answer
  is `conflict.stale`, since "what changes" was no longer true.
- "Try an amount" uses the code of an order (`line-tax.ts`), reads nothing of a seller and stores nothing.
  Its commission is held to the ledger's by `test/contracts/tax-try-commission.contract.spec.ts`.
- Audit: `tax.rate-version.{create,update,discard,schedule,cancel}` hold every rate before and after and
  who did it. The name of a version and the text of a reason are never in an audit row, a log or an event
  (they are typed by a person); the row says that a reason was given, the page shows it. The categories' rates are a list in the order
  of their codes: the version named by the row holds the codes.
- `kind`, `config` and `active` stay for nodes of the release before
  (FE-20261225-tax-rates-drop-old-columns). `tax_strategy_id` on an order names a version; the page of an
  order calls it "Tax rate version".
- Page: Settings > Tax rates, `/settings/tax/rates`, beside Settings > Tax settings, `/settings/tax`.

**Release (ADR-0073, release order 2):**

1. Write down the strategy in force (Settings > Tax) and its rates.
2. Migrate (it stops when the strategy in force holds a damaged rate). After any failure nothing changed: read
   the log of PostgreSQL ("current transaction is aborted" says nothing by itself), repair the rate if that was
   the cause, run `prisma migrate resolve --rolled-back 20261225187000_tax_rate_versions`, deploy again. Then
   the API, the worker and the admin panel together. From the migration until every node is new, nobody
   creates, edits, activates or deletes a strategy.
3. Compare "In force" on Tax rates with step 1. The strategy taken over says "Date not recorded".
4. Only then schedule the first version. After it starts nobody goes back to the release before, and
   `down.sql` refuses to run. Going back before that deletes the drafts and the scheduled versions.

## Tax settings and "Second admin required" (tax section PR 1.1, ADR-0073 decisions 6.2 and 10, 26 Dec 2026)

- `settings` owns the page's data and the rule: `docs/modules/settings/notes.md`, "Tax settings". `tax` reads the
  rule through its port `second-admin-policy.ts`.
- Scheduling a rate version reads the rule before its unit. While it is on, the admin who last changed the draft
  cannot schedule it, and both must count. The list answers `blockedBy` per draft for the asking admin, and the
  dialog explains it. The audit row says `single` or `second-admin`. Cancelling a version before its start stays
  with one admin (decision 10.2).
- The readiness list (admin panel `src/tax/settings-types.ts`, `READINESS_CHECKS`) has a row only for a check that
  is built: categories without a tax rule (`catalog`) and approved sellers without a checked GST status
  (`sellers`). The panel puts the two answers together; no module reads another for it. A later PR adds its row
  there. A count that cannot be read, or that the admin may not see, is "Not known", never done.

## The tax follows the seller's registration (tax section PR 0.4, ADR-0073 decision 2, 25 Dec 2026)

- Every line of `calculateTax` names its supplier. A `seller` line follows that seller's registration
  period in force at the server's clock: registered, the rate of its category; not registered, 0; no
  period, the same rate as before and "unknown" (null) in the answer, never "no". A `platform` line, the
  delivery Mondapac books, keeps the strategy's default rate whatever the seller is. A seller's own flat
  delivery fee, when one exists, must be a `seller` line.
- `tax` reads the registration itself, from `sellers`' restricted contract
  `seller-tax-registration.contract.ts` (yes, no or none, and an opaque period id; no number, no date),
  outside its own unit and at one reading of the clock, in batches of 100. A failed read refuses the
  whole call with `tax.seller-registration-unavailable`: checkout places no order, the cart shows no
  included tax and a seller's preview shows no figure.
- Checkout asks twice with the same lines and suppliers (before and after the discounts) and refuses
  with `ordering.check-unavailable` when the strategy, any rate (the deliveries' too), any seller's
  registration or its period differ. The buyer can simply try again.
- `ordering.seller_orders` freezes `seller_registered` and `registration_period_id` from that answer,
  both or neither (CHECK). Older orders keep null = unknown; nothing is backfilled, and a node of the
  release before writes null too, so a mixed release is safe. Order: migrations, then API and worker.
- Refunds and the commission work from the frozen rate and tax, so they need no change: $11.00 from an
  unregistered seller holds no GST and pays $1.65 commission, from a registered one $1.00 and $1.50.
- `categoryRates` answers a seller session only, for the seller of the session (it was open to a
  customer, who never used it).
- `pnpm boundaries` now has `seller-tax-registration-contract-is-for-tax` and
  `tax-is-only-for-its-callers`: a new module that needs tax is a decision with a security review.
- Taxing an unregistered seller at 0 is ADR-0073's assumption until the tax adviser confirms it.

## The built-in strategy has a rate per tax category (tax section PR 0.2, 25 Dec 2026)

- `tax.categoryRatesBps` in the Market file names the rate of every `catalog.taxCategories` code (AU:
  `taxable` 1000, `gst_free` 0). `tax.defaultRateBps` is only the rate of a line in no category, such
  as a delivery. Before, the built-in strategy was one flat rate, so GST-free goods paid 10 % and the
  commission base, which has the line's tax taken out, was too low.
- The API refuses to start when a tax category has no rate or a rate names an unknown category. A new
  category in `catalog.taxCategories` therefore needs its rate in the same change.
- `TaxSettings.builtIn` is the one source of these rates for every path: `calculateTax` (checkout),
  `categoryRates` (previews) and the included tax of a cart.
- A strategy an admin activated still wins, whatever its kind. An active `flat-rate` strategy taxes
  GST-free goods too; switching it off brings the per-category rates back. No loader
  (`scripts/ops-data`, `scripts/demo-seed`, the pilot data) or migration creates a strategy, so on
  their data GST-free goods now carry no GST. Where a person may have activated one, look in
  Settings > Tax: a row in force with one flat rate keeps taxing them.
- The Market file and the code ship, and roll back, together: the section is a strict object, so new
  code refuses the old file and old code the new one.
- Placed orders keep the rate frozen on them. Their `tax_strategy_id` is null for the built-in
  strategy of both times: read the line's frozen rate, never the strategy, to tell them apart.
- Still estimated at the default or provisional rate, never charged: an admin's promotion test cart
  and the sample of a seller's own discount, which does follow the seller's registration (FE-20261225-promotion-previews-category-rate).
- The AU rates are not tax advice: they wait for the tax adviser's written answer.

## A seller's registration can be recorded and corrected by an admin (tax section PR 0.5, 25 Dec 2026)

- `sellers` owns it (`docs/modules/sellers/notes.md`, "The GST card"). `tax` still reads `taxProfileOf` as of an
  instant; a corrected period is left out there, so an old instant can answer differently after a correction.
- Orders are not recomputed. Whoever issues documents for old orders must use what is frozen on the order, or decide
  about the difference: the change records how many paid orders lie in the changed time.

## The sellers' tax is recorded for the report (tax section PR 2.1, 26 Dec 2026)

`reporting` keeps the frozen tax and the frozen registration of every paid seller order and succeeded refund of goods, on the
seller's own day. It asks `tax` for nothing. Rules and what PRs 2.2 and 2.3 need: docs/modules/reporting/notes.md, "Sellers' tax per
sale and refund".

## Buying closes until a seller's registration is settled (tax section PR 0.6, 26 Dec 2026)

- `sellers` decides it and `tax` knows nothing of it: docs/modules/sellers/notes.md, "Closed for buying until the GST status is
  settled". It is the law and tax rule
  `buying-gate`, off at the start in AU and ZZ; the topic `unregistered-sellers` counts as in use while it is on.
- No event is sent when the adviser topic `unregistered-sellers` changes: the sweep sees it within 5 minutes.
- **For PR 1.2:** the monthly check writes the standing; nothing has to tell the gate.

## The tax adviser's answers, one lock per topic (tax section PR 1.7, ADR-0073 decision 4, 26 Dec 2026)

- **Tables.** `tax.adviser_answers` (draft, recorded, replaced, withdrawn; at most one draft and one recorded per topic;
  never edited, a trigger guards it) and `tax.adviser_letters` (encrypted under a key of its own, objects outside the row).
- **Open** means a recorded answer whose verdict is `confirmed`. No row means closed, so every topic starts closed and
  no migration or seed writes an answer. Closing counts for what is new; what was ordered, granted or published is finished.
- **Changes.** Prepare without a code; record and withdraw with a reason and a two-step code bound to
  `<answer id>:<version>`; "Second admin required" (settings) counts for recording. Audit rows, logs and events never hold the
  adviser's name, number, the answer or a reason. No event is published.
- **Who may ask.** `contracts/adviser-topics.contract.ts`, not exported from `contracts/index.ts`: dependency-cruiser lets only
  the listed readers import it (`tax-topics-contract-is-for-its-readers`). A new reader is added there and to
  `test/contracts/tax-preview-callers.contract.spec.ts`. Ask before a unit of work, never inside one.

  | Reader | Topic |
  |---|---|
  | `sellers` (`UNREGISTERED_SELLERS_TOPIC`, bound late by `SellerTaxTopicsModule`) | `unregistered-sellers` |
  | `commission-payouts`, `marketing` (commission rewards) | `commission` |
  | `promotions`: discounts that Mondapac pays | `platform-discounts` |
  | `promotions`: free delivery that Mondapac pays (over an amount, or a promotion) | `platform-free-delivery` |
  | `promotions`: cashback, referral rewards; `loyalty` | `gifts-and-credit` |
  | `promotions`: gifts with purchase, codes in a batch (points, apology and invite coupons too) | `platform-discounts` and `gifts-and-credit` |
  | `promotions`: a coupon for a free delivery (points); `memberships` | these two and `platform-free-delivery` |

- **The lawyer's topics** (`guest-sign-up-forms`, `push-marketing`, `google-one-tap`; ADR-0073 decision 4.6) are read
  through the platform port `LEGAL_TOPIC_GATE` (`src/platform/market-config/legal-topics.ts`), which this module
  answers (`AdviserLegalTopics`): closed without an answer and on a fault. Readers: `storefront`, `notifications`,
  `identity`. The readiness list of Tax settings and the question list leave them out.
- **A fault is not a "no".** `tax.unavailable`: a request does as if the topic were closed, a job tries again and
  remembers nothing.
- **The recorded answer is the only lock.** `promotions.gstRulingConfirmed` of the Market file is gone (john, 27 Dec 2026):
  legal and tax locks are opened on this page, by a Platform Administrator with a two-step code, never by code.
  `test/tax-topic-readers.spec.ts` holds every former reader of the flag closed without its answer, in both Markets.
- **On hold.** `TOPICS_ON_HOLD` (`domain/adviser-topic.ts`, and its copy in the admin panel's `answers-types.ts`): a topic that
  opens something not settled yet stays closed although its answer is confirmed, and the page says "On hold". Today
  `platform-free-delivery`: the adviser did not answer how GST counts on a delivery that Mondapac pays, and checkout has no
  rule for it. The PR that takes the topic off both lists makes sure of that answer and builds the rule; a confirmed answer recorded meanwhile then opens the topic. The admin was told so when
  recording it. Also `seller-points` (ADR-0081), until the document a shop gets for its extra points is built, and
  `google-one-tap`, until the Google client is pinned (FE-20261227-connections-one-tap-pinned-client), and
  `push-marketing`, until the consent records which limits the buyer saw (FE-20261226-push-consent-shown-limits). It never holds
  back real payments (ADR-0073 decision 4.5).
- **Before the release that split the topic** (free delivery on its own): no Market may hold a recorded, confirmed
  answer on `platform-discounts` in `tax.adviser_answers`, or discounts open while old workers still run. Record it after
  every API node and worker runs the release.
- **The letter is optional** (john, 26 Dec 2026): `letter_id` is null when the adviser's answer came without one.
- **Topics nobody reads yet:** `delivery`, `costs`,
  `accounting-method`, `seller-points`. Whoever builds the feature adds its reader, its line in `ConfigAdviserPolicy.switchedOn` (so the page can
  say "In use") and the words under `tax-answers.unlocks` of the admin messages.
- **Letters.** Same intake as the GST evidence (`src/platform/documents`): type by content, malware scan, fail closed. Job
  `tax.purge-adviser-letters` deletes a letter no answer took, and the content of one whose last answer ended longer ago
  than `tax.adviserLetterRetentionDays` (AU 1827). `sellers` and this module check base64 without a pattern over the whole
  text: on megabytes a pattern sometimes ran out of the engine's stack and answered 500.
- **Release.** The migration first, then every API and worker node, then the admin panel. Nothing changes for buyers.

## Discounts Mondapac pays do not lower the seller's taxable amount (26 Dec 2026)

- That is the starting answer of the rule `platform-discount-tax` (Settings > Rules); an admin can change it. The rule, the adviser's example ($33.00 with $8.00 off keeps GST of $3.00) and what is still open: ADR-0073, addendum of
  2026-12-26. No code of `tax` changed: it computes on the amount `ordering` gives it.
- **On the invoice** (tax PR 3.1): the sale stands whole ($33.00, GST $3.00), then "Paid by Mondapac" −$8.00 and "You paid" $25.00.

## Mondapac's own GST status (tax section PR 1.8, ADR-0073 decision 6, 27 Dec 2026)

- **Table.** `tax.own_registrations`: dated periods, registered or not registered; no period in force means unknown. At most
  one draft per Market. No migration or seed writes a period, and it is never a setting.
- **Changes.** Prepare without a code; record and withdraw with a reason and a two-step code. The orders a decision
  touches are counted again at each decision; when they cannot be counted, the decision is refused (`tax.unavailable`).
  Audit rows, logs and events never hold the reason. No event is published.
- **Orders.** Checkout freezes Mondapac's status, period and version on the order. A later correction changes no order.
- **Payouts.** Real payouts wait while the status is unknown (`OwnTaxStatusPrerequisite`); test payouts go on.
- **Delivery.** The GST on delivery is the version's rate in all three states (ADR-0073, note of 27 December 2026).
- **Release.** Migrations first, then every API and worker node, then the admin panel. Record the first status only when
  every node is new: an old node would place orders without it. After that, rolling back the order columns is refused.

## Invoices of paid orders (tax section PR 3.1, 27 Dec 2026)

- `ordering` owns them (decisions: ADR-0073, note of 27 December 2026, PR 3.1; tables: `docs/design/data/ordering.md` 3.8a).
  `tax` owns the topic `tax-invoice`; `settings` owns the rule `invoice-limits`.
- **Two locks:** `tax.invoice.enabled` of the Market file and the topic. A paid order gets its task while the first is
  on; the job issues only while both are open. Closing either makes the open tasks wait, and opening it again goes on with them.
- **Switching it on** is a pull request of its own. Before it: the adviser's word on the open points of PR 3.2 (below), the Seller terms with the clause
  published, FE-20261225-tax-registration-missing-flag, and the words "not in use yet" of Terms 5 and Seller terms 3 in
  `config/storefront-page-seeds/AU.json`. The same pull request removes `offByDefault` from the three docs pages.
- **Release.** The migration first, then every API and worker node, then the buyer site and the panels. Nothing changes for anybody
  while the switch is off.
- **Who sees whom:** an admin sees the seller's legal name and number only with `sellers.business-details.view` (`InvoicePeople.maySeeSeller`, one audit
  row of `sellers` per invoice shown); without the key the store name stays. A fault counts as no.
- **Watch** `ordering.issue-invoices`: it logs `stuck` once when a seller order was refused five times, with a code, the class of a fault and no name.

## Notes of refunds (tax section PR 3.2, 27 Dec 2026)

- `ordering` owns them (ADR-0073, note of 27 December 2026, PR 3.2; tables: `docs/design/data/ordering.md` 3.8b). `tax` owns the topic
  `adjustment-document`.
- **Two locks:** the Market's `tax.invoice.enabled` and the topic. Confirm the topic together with `tax-invoice`: with invoices open and
  this one closed, refunds of invoiced orders wait for their notes.
- **Still to be asked before the switch:** the deadline and the content of a note, and whether a refund that the platform bears needs one
  (FE-20261227-note-of-platform-borne-refund).
- **Release.** The migration first, then every API and worker node, then the buyer site and the panels: they read `notes` of an invoice.
- **Lost events:** while the switch is on, the job also looks for refunds requested in the last 14 days without a task. An event that an older node
  took in a mixed release is found that way; a longer gap is not.
- **Watch** `ordering.issue-adjustment-notes`: `ordering.adjustment-note.stuck`, once, after five refusals.

## GST on the commission (tax section PR 3.4, 2026-12-27)

- **Terms.** `commissionTaxTerms` answers `{ rateBps, method }`, or null unless Mondapac is registered and the topics
  `own-registration` and `commission` are both open. The rate is the version's, the method the law and tax rule
  `commission-tax`. What cannot be read refuses (`tax.unavailable`), so checkout opens no order.
- **Who gets them.** Checkout, in `TaxAnswer.commission`, from the reading of its own instant; and the previews of
  `commission-payouts`, through `COMMISSION_TAX_FACADE.termsInForce` (rule `own-resources`, not over HTTP).
- **Arithmetic.** `domain/commission-tax.ts`, one pure function, in `contracts/commission-tax.contract.ts`: only `commission-payouts` may
  import it (dependency rule `commission-tax-contract-is-for-the-ledger`).
- **To start it:** confirm both topics, then record Mondapac's registration. It starts with the first day of the period.

## Tax invoices for the commission (tax section PR 3.5, 2026-12-30)

- They live in `commission-payouts` (its notes); `tax` only answers which adviser topics are open. ADR-0073, note of 30 December 2026.
- **To start them:** the topics `own-registration` and `commission`, and for notes `adjustment-document`; Mondapac's legal name and number under
  Business details; then `tax.commissionInvoice.enabled` in the Market file.
