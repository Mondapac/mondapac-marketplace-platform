# reporting: facts and daily rollups of the dashboards (dashboards upgrade, option B, phase 3)

Speed mode (CLAUDE.md): no G1/G2. The owner chose option B of the dashboards upgrade on
22 Nov 2026. The spec is sections 2 to 4 and 6 of the design
(`design/admin/dashboards-upgrade/dashboards-upgrade-fa.html` in the project files); the phase plan
is `handoffs/dashboards-upgrade/phase-plan.md` there.

## Rules

- `reporting` never reads another module's table. Facts arrive from the owners' facades: the event
  worker (PR 10), the nightly 7-day reconcile (PR 10) and the history backfill (PR 12).
- Every fact and rollup carries `market_id` and `tenant_id`. `market_day` is the day of the instant
  in the Market's configured zone (Market configuration), never UTC.
- Money is BigInt minor units with its currency. Every amount includes tax and has its tax beside
  it, so the amount without tax is `amount - tax` (GMV with and without GST).
- GMV counts goods only, after discounts, of paid seller orders, on the paid day. Shipping is kept
  apart.
- A refund counts on its own day: its goods are negative sales entries on that day, and the day of
  the order it refunds never changes, so a past day's number stays as it was.
- A fact is the owner's state as read, not a delta: recording it again writes the same rows, and
  calls in any order converge.

## Tables (`20261122200000_reporting_daily_rollups`)

- `seller_orders`: one per seller order; the four instants (paid, cancelled, shipped, delivered)
  with their Market days, goods and shipping totals, `shipped_on_time`.
- `refunds`: one per succeeded refund, positive totals (goods and shipping, with tax).
- `sales_entries`: goods per category of a sale (positive) or of a refund (negative). The nil UUID
  is the category of goods whose category could not be read.
- `daily_seller_sales`: one row per Market day, seller and currency. Refunds there are NEGATIVE,
  like the refund sales entries and `daily_category_sales`, with goods and shipping apart: net GMV
  of a range is `sum(goods_amount + refund_goods_amount)`, without tax
  `sum(goods_amount - goods_tax_amount + refund_goods_amount - refund_goods_tax_amount)`.
- `daily_category_sales`: one row per Market day, seller, category and currency.
- `inbox`: the worker's idempotency (P 6.4).

The application role may rewrite a fact's measures but never its keys, seller, order or currency;
sales entries and rollup rows are replaced as a whole (delete and insert), so the rollups have no
UPDATE grant. A fact that names another order, seller or currency than the stored one, or a refund
whose seller or currency differs from its seller order's, throws `ReportingFactConflict` (Hassan).
Every fact is in the Market's default currency, and its goods by category add up to its goods.

Concurrency (Mojtaba): callers run `FactRecorder` in a SERIALIZABLE unit; two events of one seller
day then conflict with a 40001 the platform retries, instead of one missing the other's fact.
Seller days are rebuilt in a fixed order (day, then seller). Growth and retention:
`docs/design/data/reporting.md`.

Not everything here is rebuildable any more (Mojtaba M1, dashboards v2 phase 2):
`seller_monthly_goals` holds the sellers' own goals, authored data no backfill can bring back. Any
future reset or rebuild runbook of reporting must leave that table out, and it stays in backup and
point-in-time recovery scope like every module's own data.

Early warning (Mojtaba, 24 Nov 2026): units of DIFFERENT sellers and days can also meet. When the
reporting db-specs shared one database and ran in parallel, their SERIALIZABLE units failed with
40001 at random (3 of 3 local runs of the five reporting files): on near-empty tables the predicate
(SIREAD) locks are relation-level (a sequential scan) or cover the single index page that holds
every key, so unrelated seller days read as rw-conflicts. Each of those spec files now has its own
database copy (`test/db/global-setup.ts`); the isolation level is unchanged. In production the
tables are indexed on the deleted prefixes (primary keys from `market_id, market_day, seller_id` and
`market_id, kind, source_id`), so index scans take tuple or leaf-page locks and such false conflicts
between concurrent projector units (event worker, nightly reconcile, backfill) MAY still happen
under load, much more rarely; the platform's retry absorbs them. Measure the 40001 and retry rate of
reporting units first, then in this order: confirm with `EXPLAIN` that the unit's queries use index
scans; check the granularity of `pg_locks` rows with `mode = 'SIReadLock'`; only then consider
`max_pred_locks_per_relation` / `max_pred_locks_per_page` tuning or partitioning the events by seller
day (FE-20261124-reporting-serializable-predicate-locks).

Slow commits (23 Dec 2026): PostgreSQL refuses the second of two units on one seller day as soon as
the first starts to commit, before its WAL is flushed. When that flush outlasts the platform's three
short pauses, the second unit uses up its four attempts and `runOnce` throws
`TransactionConflictError`. Nothing is lost: the unit rolled back with its inbox row, and the
dispatcher delivers the event again (30 s back-off, ten attempts). A db-spec that races two such
units and expects both to succeed must use `holdRetriesUntil` (`test/db/persistence-support.ts`),
as `reporting-ledger.db-spec.ts` does.

## Code

- `application/fact-recorder.ts` (`FactRecorder`): the one write path. It writes the facts, then
  rebuilds every seller day the facts touched before and after the write (`domain/rollup.ts`), in
  the caller's unit.
- `domain/facts.ts`: Market day, `withTax` (a price with or without tax, as an amount with tax),
  the sale and refund entries.

## What reporting reads of the owners (PR 10)

All rule `system`, not exposed over HTTP; ids and money only (no name, address, email or customer).

- `ORDERING_REPORTING_FACADE` (`ordering/contracts/ordering-reporting.facade.ts`):
  `sellerOrderReportFacts` (at most 100 seller orders: goods per line after discount with tax,
  shipping after discount with tax, paid, cancelled, shipped and delivered times, on time),
  `refundReportFacts` (succeeded refunds only, with the Offer of each refunded line); both with the tax
  rate frozen on each line and the seller's registration frozen on the seller order,
  `sellerOrdersChanged` and `refundsSucceeded` (ids whose instants fall in a window, keyset-paged by
  id, at most 500; a window with no start is the whole history, for the backfill).
- On time (for now): the seller handed the order over (ready, else shipped) by its ready-by promise
  (`readyByOf`, counted from the seller's acceptance since the seller accept flow, 30 Nov 2026; the
  payment time while the Market's acceptance step is off). Null with no promise (not accepted yet,
  or no minutes), or unshipped within it; false once it passed unshipped. To be
  replaced by the per-delivery-method promise of phase 1 (repo register FE-060, project register FE-093).
- `CatalogFacade.offerPrimaryCategories` (at most 200 Offers): the primary platform category of the
  product's published revision; a deleted Offer still answers. The category is read when the fact is
  written, so a later move of the product changes past days only at the next reconcile or backfill
  (repo register FE-059, project register FE-092).
- `SellersFacade.operatingZones` (at most 100 sellers): the zone a seller's tax day is counted in.
- No customer id is copied into reporting (repo register FE-061, project register FE-094).
- The fact reads load the whole request at once: one read of the orders (seller orders and lines
  included) per seller-order call, one of the refunds and one of their orders per refund call
  (Mojtaba, PR 10 finding 2).
- The changes scans walk `seller_orders` and `refunds` by `(market_id, id)` and filter each row: no
  index answers an OR of nine instants, one on the order and one on the refunds (acceptance, courier
  booking, the seller order's own cancellation and a failed refund joined for the delivery costs, PR 1.3). Correct for the backfill and cheap
  at launch volume. Trigger: when `ordering.seller_orders` passes about 200k rows of a Market, or a
  nightly run takes more than 2 s, run one keyset query per instant (cancellations by the ids of the
  orders cancelled in the window), merge them in memory, and add the partial indexes
  `seller_orders (market_id, ready_at, id) WHERE ready_at IS NOT NULL`, the same for `shipped_at` and
  `delivered_at`, `orders (market_id, cancelled_at, id) WHERE cancelled_at IS NOT NULL` and
  `refunds (market_id, settled_at, id) WHERE state = 'succeeded'` (Mojtaba, PR 10 findings 1 and 3;
  repo register FE-062, project register FE-105).

### Delivery cost report: the owners' reads (PR 1.2)

The reads behind the `reporting.delivery_costs` table, all rule `system`, at most 100
seller orders a call, two or three statements a batch, no HTTP. Ids, codes and money (tax included)
only: no buyer, address, order reference, carrier reference, tracking link or raw carrier status.

- `ORDERING_REPORTING_FACADE.deliveryReportFacts`: paid courier seller orders only (a pickup and an
  unpaid order are absent; one from before quotes has a null `quote`, PR 1.3). Price before its
  discount, discount (free delivery) and its reason (`threshold`, `offer`, `both`; null with a
  discount = older than the reason), delivery part of the SUCCEEDED refunds, the quote (fleet,
  amount, margin), stage, fulfilment, refunded in full, delivery attention, cancelled and first
  courier booked times. Buyer paid =
  price - discount - refunded. Fulfilment and attention are there for the net: the report must use
  the rule of the Delivery costs list (`deliveryNet`), or the two would differ on a delivery whose
  courier cost is unknown, or that closed before pickup.
- `SHIPPING_REPORTING_FACADE.deliveryReportCosts`: the live booking (fleet and progress), the
  fallback fleet with its booked price, the summed fleet fees. A fallback with a null price is an
  UNKNOWN cost, never zero and never the quote. The booked price is answered instead of the stored
  `difference`, which is never below zero and so hides a cheaper replacement.
- `COMMISSION_PAYOUTS_REPORTING_FACADE.deliveryCredits`: the `shipping` and `refund-shipping` rows
  summed per seller order. Ask only for courier orders: the ledger cannot tell them from others.
  Like the facade's other reads it takes 1 to 100 ids: an empty list is refused, not answered empty
  as ordering and shipping do, so skip the call when a batch has no courier order.
- `SHIPPING_REPORTING_FACADE.deliveriesChanged` (PR 1.3): the seller orders with a booking, a
  fallback or a fleet fee written in a window, by id, at most 500 a page. Ordering does not see a
  rebook, a fallback price or a fee.

### Delivery cost report: the facts (PR 1.3)

`reporting.delivery_costs`: one row per paid courier seller order (a pickup has none). Table, CHECKs
and indexes: `docs/design/data/reporting.md`. No customer, address, postcode or reference.

- **The rule** is one pure function, `deliveryCostOf` (`domain/delivery-cost.ts`); the figures of the
  Delivery costs list (`deliveryNet`, PR 2221) follow the same one, and a change goes in both until
  the list reads from here (PR 2.3).
  - Buyer paid = price - discount - succeeded refunds. Cost = courier price + fleet fees. Result =
    buyer paid - cost - delivery money credited to the store by mistake and not taken back. Tax is
    included: a gross margin before tax, not a profit.
  - Courier price = the booked price of a fallback (also when cheaper), else the quote; 0 when the
    courier was cancelled and the part is closed, so its fees are the cost.
- **`cost_status`**: `estimate` (has a cost and a result), `unknown` (a fallback price
  nobody could read, or a fleet that never answered a booking or a cancel), `waiting` (no courier
  yet, or the last one cancelled on an open part), `not-counted` (closed before a courier was booked,
  also with only a partial refund: there was no delivery), `not-recorded` (older than quotes).
  Without a cost the figures are NULL, never 0. Since PR 3.3 also `confirmed`, with a cost and a
  result too (see "The confirmed cost" below).
- Two points where this is more exact than the list: shipping's live booking wins over ordering's
  note of a problem (a rebooked order has a courier again), and it proves a booking ordering failed
  to note.
- **Day**: everything belongs to the payment day in the Market's zone; a later refund, fee or courier
  change alters that day.
- **Worker**: `reporting.record-delivery-costs`, nine subscriptions of its own
  (`presentation/subscribers/delivery-costs.subscriptions.ts`): paid, accepted, ready, shipped,
  delivered, cancelled (order and seller order), refund succeeded, and shipping's
  `carrier-delivery-progressed` (booked, rebooked, cancelled, moved on). Events carry ids; the facts
  are read again before the unit. An order's cancellation re-reads the parts already recorded.
  Not subscribed on purpose: `ledger-recorded` (delivery credits exist on old orders only; the
  refund event and the reconcile cover them). A fleet fee has no event
  (FE-20261224-delivery-costs-fleet-fee-event).
- **Older reads never win**: `read_at` is taken before the first owner is asked, and a write leaves a
  row with a later `read_at` alone. There is no rollup, so the units are READ COMMITTED. `read_at`
  is the clock of the process: between two worker instances whose clocks differ, an older read can
  win by that difference, until the next event or the reconcile.
- **A refund that fails** has no event, and it opens a part again that a pending full refund had
  closed. Ordering's change window names that seller order, so the reconcile corrects the row.
- **Region**: shipping removes a quote (and its postcode) after a day, so a known region is kept, and
  an unknown one is filled from `reporting.seller_orders`. An older delivery can stay unknown.
- **Reconcile**: `reporting.reconcile-delivery-costs` (daily): what ordering, shipping and the refunds
  changed in seven days, then every `unknown` or `waiting` row whatever its age (a problem an admin
  closed has no event). Same batches, retries and `reporting.fact-write-failed` log as the others.
- **Backfill**: `reporting.backfill-delivery-costs` (every 5 minutes and at worker start, 20 pages of
  100 or 60 s a run), progress kind `delivery-costs` with a window end of its own. To run it again,
  delete that Market's `delivery-costs` row of `reporting.backfill_progress` as the migration role.
  The report is complete for the past once `finished_at` is set.
- `buyer_paid_amount` has no floor on purpose: a refund above what was paid is wrong data at its
  owner, and it must show here instead of being cut to 0.
- A delivery in another currency than the Market's, a negative amount or a changed identity is
  refused, logged by id and passed over by the reconcile and the backfill.

### Delivery cost report: the API (PR 1.4)

- **Key**: `reporting.delivery-report.view`, protected. The default Viewer is given every unprotected
  `.view` key, and it must not see the platform's delivery profit and loss (owner, 24 Dec 2026). Only
  the Platform Administrator holds it, and only they can put it in a custom role.
- **`GET reporting/admin/delivery-report`** (`period`, `from`, `to` as the dashboard, default `30d`, at
  most 13 months; any other key is a 400): the totals with the period before and the changes, one row
  per Market day, the bridge, the breakdowns (courier, state, method, the ten stores with the highest
  cost and the others together), free delivery by reason and the ten biggest losses. Amounts are
  strings of minor units, GST included.
- **Only `confirmed` and `estimate` rows are in an amount.** The others are counted in `notInResult` (`waiting`,
  `unknown`, `notRecorded`, `notCounted`), never as zero.
- **The bridge** adds up to the result exactly; a zero row is left out: `margin` (price - quote),
  `free-delivery`, `refunded`, `courier-changed` (booked price against the quote), `courier-cancelled`
  (the quote of a booked courier that was cancelled: a gain that offsets the refund), `courier-fees`,
  `credited-to-stores`. PR 3.3 adds `invoice-difference`.
- **Courier** of a row: the fleet booked last, else the quoted one. `key: null` = not known.
- **Loss reasons**: what took money off, the largest amount first; `price-below-quote` when the buyer's
  price did not cover the quote.
- **`history`**: `finished` false while the backfill runs; `completeFrom` is the first Market day that
  is complete (the day after the backfill's window end), null before it starts.
- **Names** come after the reads, from their owners: store names through `readAdminStoreNames`, order
  references through `ORDERING_REPORTING_FACADE.sellerOrderReferences` (key `ordering.order.view`).
  A refusal or a failure leaves them null; the figures still answer. Nothing is stored. An admin
  without the sellers key sees public store names only, so a store not approved yet has no name on the
  screen and in the export.
- **`GET reporting/admin/delivery-report/export`** (`breakdown=day|courier|state|method|store`, default
  `day`; `format=csv|xlsx`): needs `reporting.marketplace-report.export` too. Every store is listed,
  and the deliveries left out have columns of their own. Audited as
  `reporting.delivery-report.exported` (range, breakdown, format, row count; never a figure).
- **Reads**: eight statements in one read-only unit without a transaction, so a delivery written
  between two of them can differ for one load (FE-20261224-delivery-report-one-snapshot). Measured on
  300,000 rows in 13 months: at most 85 ms a statement, the losses from their partial index.
- Deferred: a breakdown by area (FE-20261224-delivery-report-area-breakdown), an alert on the month's
  loss (FE-20261224-delivery-report-loss-alert), amounts without GST
  (FE-20261224-delivery-report-without-gst). Done since: the result in the net revenue figure
  (FE-20261224-delivery-report-net-revenue).

### Delivery cost report: the Deliveries list (PR 2.3)

- **`GET reporting/admin/deliveries`** and **`/export`** read `reporting.delivery_costs`. They replace
  `GET ordering/admin/delivery-costs`, which stays, marked deprecated, until the panel reads the new
  one (PR 2.4).
- **Keys**: `ordering.order.view`, as before. What the platform pays (`costs`: fleet price, margin,
  courier, fees, result) also needs `shipping.carrier-delivery.view`. Without it `costs` and the loss
  count are null, a sort by a cost falls back to newest payment first, and the tab Loss or a filter by
  `courier` or `costStatus` is a 403: a filter would tell what the columns hide.
- **Tabs** `all`, `loss`, `cost-over-cap`, `in-progress`, `delivered`, `cancelled`. **Filters** `q`,
  `search`, `deliveryMethod`, `fleet` (quoted), `courier` (booked last, else quoted), `state`,
  `freeDelivery`, `costStatus`, `sellerId`, `from`/`to`. `not-recorded` picks the rows whose courier,
  state or reason is not known, so every count of the report can be opened as a list. **Sorts** `paid`,
  `result`, `courier-cost`, `buyer-paid`, `fleet-price`, `margin`; unknown amounts come last both ways.
- **`from` and `to` are Market days**, both included, with the report's own rules. A filter on a report
  figure opens exactly the rows behind it. An unknown query key is a 400, so an old `paidFrom` cannot
  be passed over in silence.
- **No personal data is stored or logged here.** Order references, buyer names and the cost-over-cap
  flag come from ordering's facade (`deliveryRowLabels`, `deliveriesMatching`,
  `deliveriesOverCostCap`), store names from sellers, only for the rows shown.
- **The export is audited** (`reporting.deliveries.exported`: format, row count, chosen rows or filter,
  whether the buyer column and the costs were in it; never a value), because one file can hold 10,000
  buyers' emails. The row is written before the first byte; without it there is no file. A download
  that breaks off half way keeps its row.
- **Known, kept from the old list**: the flag and the tab "Cost over cap" need no shipping key. They
  tell that the booked courier passed the cap, not by how much (Hassan, 24 Dec 2026).
- **When an owner does not answer**: labels are null and the list still answers. A search or the
  cost-over-cap tab is a 503, because an empty list would read as "none". A file is a 503 as well.
- A search takes at most 2,000 matching deliveries, newest first, and says so (`searchCapped`). The
  cost-over-cap tab takes the first 1,000 open flags and logs when there are more
  (FE-20261224-deliveries-over-cap-limit).
- **Only the Market's currency** is listed, as in the report.
- **Freshness**: a row follows its events and the nightly reconcile, so it can be a few seconds behind
  the order. `history` says whether the backfill has finished, as in the report.
- **Speed** (200,000 rows in one Market, local PostgreSQL 16): newest page, cursor page and losses by
  size under 1 ms; all rows by result and the tab counts 20 to 35 ms each. No new index.

### Delivery cost report: the report page (PR 2.1, moved by analytics section PR 6)

- **Where**: Analytics > Delivery costs, `/analytics/delivery-costs?period=` (`from`, `to`) in the admin
  panel, `apps/admin/src/sales/delivery-costs/report/`. It opens on 30 days. The old address
  `/delivery-costs?tab=report` redirects to it on the same range
  (docs/design/domain/ordering-admin-delivery-costs.md, `report-href.ts`). Links to the list carry the
  period, and "View report" on the list leads back to it.
- **Higher courier costs to check** (`src/analytics/costs-to-check.tsx`) is one line above the report,
  for who also holds `ordering.order.view`: the open deliveries over the cost cap now, whatever the
  period, with a link to them. It is `costsToCheck` of the KPI section `delivery-costs`, asked for
  `period=today` so a long or refused range neither slows nor hides it; it fails alone.
- **One read** answers the whole report, so its cards load, or fail, together: a failure is one error
  with Try again, and the title and the period stay.
- **The result** has no percentage against the period before (it can cross zero): the card prints the
  amount before, or says there were no deliveries. The other changes are neutral, neither good nor bad.
- **The chart** is `LineAreaChart` with `compareAs="measure"`: two measures of the same days, the gap
  shaded, "View as table" for the same figures.
- **A code the panel does not know** (a new bridge row, courier or loss reason) shows as "Other" or as
  the code, so the rows still add up.
- **Export** downloads the breakdown chosen on the page, or one row for each day.
- **While the backfill runs** a note names the first complete day, and only when the shown days or the
  ones compared with start before it.
- **Figures open their deliveries** (PR 2.4), for who holds `ordering.order.view` and
  `shipping.carrier-delivery.view`: the counts that are not in the result, the Deliveries number of a
  breakdown row, a free delivery reason, a day of the chart, and "View deliveries" of the losses (tab
  Loss, largest first). All keep the days of the report (`rowsHref` in `report-href.ts`). Without the
  costs key only "View deliveries" is a link, to the same days. "Other stores" and a code the panel
  does not know have no filter, so no link.
- **`IN_RESULT`** (`report-href.ts`) is the filter of the rows that are in the amounts, today
  `costStatus=known`: confirmed or an estimate, the rows in the amounts.

### Delivery cost report: the Deliveries tab (PR 2.4)

- **Where**: `apps/admin/src/sales/delivery-costs/`, on `GET reporting/admin/deliveries` and `/export`.
  The columns, filters and addresses are in docs/design/domain/ordering-admin-delivery-costs.md.
- **`states`** was added to the body: the region codes of the Market's address settings, for the state
  filter, so the panel names no country's states.
- **Without the costs key** (`canSeeCosts`): the cost columns, the tab Loss, the filters Courier and
  Cost status, and the cost sorts are not offered. A link or a shared saved filter that needs them
  makes no request (the API would answer 403): the list says so and offers itself without them.
- **Paid** is in Market days, as in the report, so a link and its figure agree. The times in the rows
  stay in the viewer's zone. A custom range works on the list and in a link, not in a saved filter
  (FE-20261224-deliveries-saved-custom-range).
- **Saved before this version**: a saved filter opens as it was (the sort by buyer paid works again),
  and a saved choice of columns shows Result where it had Net.
- **A link is only a start** (`list-link.ts`): what the admin changes leaves the address, so a reload
  does not bring it back. `period`, `from` and `to` are the report's and stay for the way back.

### Delivery cost report: the confirmed cost (PR 3.3)

- **What a confirmed courier invoice changes.** Shipping's `deliveryReportCosts` answers `invoiced`
  for a delivery: the trip billed by its last courier (`price`), whether that courier billed a cancel
  (`cancelBilled`), the other counted charges (`other`: adjustments, money given back, the trip of a
  courier that was replaced) and the charges in dispute. Only lines with `counts = true` are a cost;
  how they add up is `courier-invoice-cost.ts` in shipping.
- **Fees are never added twice.** `fees` is what the fleet reported (`fleet_fees`) until a confirmed
  invoice counts a charge of the same fleet and reason (waiting, return, cancel, other); then it is
  the billed amount. A disputed charge replaces nothing. The match is by seller order, fleet and
  reason, because a reported fee does not name its booking (FE-20261224-fleet-fee-booking).
- **`confirmed`**: the trip is billed, or the courier is gone, the part is closed and its cancel is
  billed. The billed price replaces the estimate, also where the cost was `unknown`. Other charges
  are added to an estimate too, which stays an estimate until the trip is billed. `waiting`,
  `not-counted` and `not-recorded` do not change.
- **Columns**: `courier_estimate_amount` (what was expected, kept so the difference can be shown),
  `courier_price_amount` (what counts), `invoice_other_amount` (signed), `disputed_charges` and
  `disputed_amount` (any status). `cost = courier_price + fees + invoice_other`.
- **Report**: `courier-changed` now compares the quote with the estimate, and the new row and loss
  reason `invoice-difference` holds the billed price against the estimate and the other charges; a
  billed fee is in `courier-fees`. `totals` has `confirmedDeliveries`, `estimatedDeliveries` and
  `otherInvoiceCharges`; the export has the same columns and two for what is billed, not counted.
- **Billed, not counted** (`billedNotCounted`): charges in dispute, left out of every amount. One for
  a delivery counts on the day that order was paid. One for a delivery the platform does not know
  counts on the day of its invoice (`reporting.courier_invoices.unplaced_*`); the export by store
  gives those a row of their own, "No known delivery". A charge that was closed is in neither.
- **Worker**: `reporting.record-courier-invoice` takes shipping's three invoice events (confirmed,
  voided, dispute settled), records the invoice and asks for its deliveries. An invoice can bill
  thousands of deliveries, more than a handler's 20 s, so the job `reporting.sync-courier-invoices`
  (every minute and at worker start, 20 pages of 100 or 60 s a run) reads them again page by page
  with a cursor on the invoice row. A later event starts the invoice again; a run that was already
  going cannot move the new cursor. An invoice that fails is passed over until the next run, so it
  never holds the others up. So the figures follow a Confirm or a Void within a minute or two
  (FE-20261224-delivery-report-invoice-sync-note).
- No charge can fall between the two: a line names a booking and its seller order, or neither (the
  CHECK `courier_invoice_lines_booking_check` in shipping), and one with neither never counts.
- **Void** returns each delivery to its estimate: the same read, with no charge left.
- **Reconcile**: shipping's change list also names the deliveries of invoices confirmed, voided or
  settled in the seven days, and the invoices themselves are recorded again.
- **Deliveries list**: the filters `costStatus=confirmed` and `known` (confirmed or estimate), and each row and the file show how a cost is
  made up: `courierPrice` + `fees` + `otherInvoiceCharges` = `courierCost`.
- **The report page**: the note at the top says how many costs are confirmed and how many are estimates,
  and the bridge card names the charges in dispute under the result ("Billed, not counted"). With no
  delivery in the result, the note names them.

### Net revenue: the reads of ordering and the seller ledger (net revenue, PR 1.1)

Two new reads for `reporting.order_net_revenue` (read by PR 2.1, below), rule `system`, at
most 100 ids a call, no HTTP. The older reads and `LEDGER_REPORT_KINDS` are unchanged: the readiness
check and the nightly match compare exactly those kinds.

- `ORDERING_REPORTING_FACADE.orderNetRevenueFacts`, by ORDER id: a paid order with every seller
  order (`ledgerState`) and its lines (goods charged, `taxInclusive`, the platform's share of the
  discount) and every SUCCEEDED refund (`lossBearer`, `ledgerRecordedAt`, goods per line). The
  delivery part of a refund is not here: it is in the delivery result.
- `COMMISSION_PAYOUTS_REPORTING_FACADE.ledgerNetRevenueEntries`, by seller order id (1 to 100): the
  `refund-sale`, `dispute-debit` and `dispute-reinstate` rows, each with its line and its refund or
  dispute.
- **One tax basis.** `platformDiscount` and `refund-sale` are on the price as set. What went back to
  the buyer includes the tax, so where `taxInclusive` is false take the refund line's tax out before
  comparing it with a `refund-sale`.
- **Read ordering first, the ledger second.** Ordering marks a sale or refund only after its rows are
  written, so what is marked has its rows. A refund that succeeds between the two reads can have rows
  and be absent from the facts: leave out a `refund-sale` whose `sourceId` is not a refund read, and
  the `refund-commission` of the same refund with it, or the commission comes out too low.
- 100 orders can hold more than 100 seller orders: split the ledger read into batches of 100.
- A line placed before its tax was recorded has `goods.tax` 0. Where tax comes on top of the price its
  `goods.amount` is short by that tax too: do not take it as known.
- `ledgerRecordedAt` is also set on a refund with nothing to post, such as one the platform bears.

**Gaps in the events (closed by PR 2.2, below).** `commission-payouts.ledger-recorded.v1` alone does
not tell reporting that an order stopped waiting:

- It is published with the rows, BEFORE ordering marks the seller order or the refund in a unit of
  its own. A quick subscriber still reads `pending`, or a null `ledgerRecordedAt`.
- A posting without rows publishes nothing: a refund the platform bears, a seller order or refund
  whose lines were all free. Ordering still marks it.
- `decide-dispute` writes its `dispute-debit` or `dispute-reinstate` row without that event.
- The nightly windows do not see the marks either: `refundsSucceeded` goes by the time the refund
  succeeded, and `ledger_state` has no time at all.

### Net revenue: the table, the rule and the writers (net revenue, PR 2.1)

`reporting.order_net_revenue` holds one row per paid order with Mondapac's net revenue of it, and
`reporting.platform_credits` the credit given outside an order. PR 3.1 (below) reads
the figure. The events, the nightly check and the backfills are in the next section.

- **The rule** is `orderNetRevenueOf` (`domain/order-net-revenue.ts`), the only place that adds the
  parts up: commission + delivery result - goods discounts the platform paid - cashback - refunds the
  platform bore - card and dispute fees - lost disputes. All of it belongs to the day of payment.
- **It is cash.** What the buyer paid, less refunds, sellers, courier, fees, credit, what a bank took
  and the tax collected on top, equals the sum of the parts to the last minor unit.
  `domain/order-net-revenue.spec.ts` books orders on the side and holds this for both tax bases.
- **States.** A part is `known`, `waiting` (a later event settles it), `disputed`, `unknown` (nobody
  will tell) or `not-recorded` (older than the records). One part that is not known leaves the WHOLE
  order out. The order's status is the state no event settles first: not-recorded, unknown, disputed,
  waiting; `counted` when all are known. `not-recorded` never changes; the nightly check reads the
  other three again.
- **The commission** is known only while reporting's own `ledger_entries` agree with what the seller
  ledger held when the order was read. So the order waits while the ledger worker is behind, and also
  after a refund's commission came in until the order is read again: the commission would be gone and
  the discount it gave back not yet.
- **Discounts** come back only as far as a refund took more from the seller than it gave the buyer,
  per line, on the price as set. Rounding can leave a line one minor unit off per partial refund,
  below zero too; it is exactly 0 again once the line is refunded whole.
- **Delivery** is the sum of `delivery_costs.result_amount`. Ordering's `deliveryReportFacts` tell how
  many courier deliveries the order has; fewer rows than that wait. A delivery closed before a courier
  was booked is 0, unless delivery money stayed with someone: then `unknown`.
- **Disputes.** Lost: the amount less what sellers repaid (the whole amount while nobody decided).
  Withdrawn without an outcome, won and not back yet, or repaid by a seller although no money is
  away: `disputed`. About another payment than the order's, or in another currency: `unknown`.
- **Tax.** No GST is worked out on Mondapac's fees or costs. A dispute counts its whole amount and a
  delivery its whole price, tax included, also in a Market with tax on top. A line placed before its
  tax was recorded has a tax of 0: that changes the GMV only where the price includes the tax.
- **Writers.** `recordOrderNetRevenue` reads the owners first, outside any unit, in this order:
  ordering, commission, `refund-sale` rows, cashback, fees, disputes, dispute decisions. Then, in one
  unit: the source rows, the order's row if missing, its lock
  (`reporting.lock-order-net-revenue`, in order id order), reporting's own sources again, the sum.
  The delivery and the ledger recorder end the same way in their own units, so two writers of one
  order never lose each other's part. Any new writer must go through `OrderNetRevenueRecorder`.
- **An older read never replaces a newer one**, owner by owner.
- The ledger writer finds the order through `reporting.seller_orders`; a ledger row that arrives
  before that fact refreshes nothing. The row then still waits, and the next read settles it.
- **Credits.** `recordPlatformCredits` takes referral rewards (promotions), admin credits (wallet) and,
  since marketing PR 6.3, the store credits buyers take with points (wallet, source `wallet-points`, kind
  `points-reward`, the id is the grant's journal). Paying with such a credit is never a cost again, and one
  that ends unused stays a cost, as in Marketing cost.
  A cashback and a reward that a seller funds are left out; a failed credit is kept with 0.

### Net revenue: events, nightly check and backfill (net revenue, PR 2.2)

**The events** (`presentation/subscribers/net-revenue.subscriptions.ts`). Each names an order or a
credit; `RecordNetRevenue` reads the whole of it again from every owner and records it once per event
(`reporting.inbox`). Never a difference: no order is promised between two events.

| Event                                                           | Why                                                                                                            |
| --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `ordering.order-paid.v1`, `ordering.refund-succeeded.v1`        | the order appears; its goods change                                                                            |
| `ordering.ledger-marked.v1` (new)                               | ordering marked a seller order or a refund as handled by the ledger; also when the ledger had nothing to write |
| `commission-payouts.seller-order-dispute-decided.v1` (new)      | who bears a lost dispute was decided                                                                           |
| `payments.fee-charged.v1`, `payments.dispute-changed.v1`        | the card fee, the dispute's fee, the dispute                                                                   |
| `promotions.credit-changed.v1`                                  | a cashback goes to its order, a referral reward to `platform_credits`                                          |
| `wallet.admin-credit-given.v1`, `wallet.points-credit-given.v1` | to `platform_credits`                                                                                          |
| `wallet.admin-credit-taken-back.v1` | the credit again, with what admins took back of it (accounting PR 2.6) |

- The two new events have a type of their own, not a new `cause` of `ledger-recorded`: a worker of the
  older release dead-letters a value it does not know, and the catalogue contract refuses the change.
- A ledger row and a delivery cost need no subscription here: their workers add the order up again in
  the unit that writes them.
- An event that meets a lock timeout (55P03) throws, leaves no inbox row and is delivered again (30 s,
  doubling to 1 h, ten attempts). Covered in `reporting-net-revenue-sync.db-spec.ts`.

**The nightly check** `reporting.reconcile-net-revenue` (24 h) reads again and repairs:

1. the orders changed, or refunded, in the last 7 days;
2. the orders paid 14, 30, 60, 90, 120, 150 and 180 days ago, each on three nights in a row (a restart
   can move the job by up to a day, which would skip a single day): a dispute, its decision or a
   cashback taken back comes late, and only its event says so;
3. every order that is `waiting`, `disputed` or `unknown`, **whatever its age**. A card fee of zero has
   no event, and an order can go back to `waiting` without one. Where only reporting's ledger rows are
   behind, they are fetched first through `recordLedgerOf` (closes FE-179 for the orders that wait);
4. the credits given in the last 90 days. `givenAt` is taken before the commit, so a credit committed
   just now can be missed by one night; the next night, and its event, bring it.

- It logs `reporting.net-revenue-corrected` (a warning, order ids only) for each order that counted and
  was wrong. That means an event was lost or late: look for dead deliveries of the
  `reporting.net-revenue-*` subscribers. An order that only stopped waiting is no difference; it is in
  the count `settled`.
- An order whose part is `unknown` for good is read every night for ever. Watch `open` in the job's log;
  the limit is in FE-20261224-net-revenue-late-corrections.
- An order paid more than 182 days ago whose event was lost stays wrong until its next event. So does
  one between two checkpoints until the next of them.

**The backfill** `reporting.backfill-net-revenue` (5 min, 20 pages or one minute a run) has four rows
in `reporting.backfill_progress`: `referral-credits`, `admin-credits`, `points-credits` and `net-revenue`. The orders
start only when `seller-orders`, `ledger` and `delivery-costs` have ended. A run after the end reads
only the progress rows.

- No amount shows until all four rows of the Market have `finished_at` (next heading).
- A refused order or credit is logged by id (`reporting.fact-write-failed`), counted in `failed_facts`
  and passed over; the rest of its batch is written. Fix the cause and delete the kind's progress row to
  read the history again. A fact that failed for a passing reason stops that kind before its cursor
  moves.

**Deploy.** During a rolling deploy a worker of the older release can claim a delivery of one of the new
subscribers and dead-letter it (`unknown-subscriber`). The backfill reads every order paid before it
started and the nightly check the days after, so nothing has to be done by hand. After a rollback the
rows stop moving; the nightly check of the next release repairs the last 7 days, the checkpoints and
all that wait.

**Points credits, deploy** (migration `reporting_points_credits`). The migration first, then API and worker
together, before `loyalty.enabled`. An older node reads both tables as before; only the new worker writes the
new values. From the moment the new API answers, net revenue, the take rate and the commission alone show no
amount (`history-not-loaded`) until the `points-credits` row of `backfill_progress` has `finished_at` and no
`failed_facts`. The job runs every 5 minutes, so that is normally its first run. A failed read makes it
longer; a refused credit holds the amounts back until its cause is fixed and the row is deleted (see the
backfill above). Turn `loyalty.enabled` on only after that, with this release on every node. An older
worker beside the new API can lose a credit event it takes; the nightly check brings it.
**Rolling back:** `loyalty.enabled` off first, then the code. If credits were already given for points, do not
run `down.sql`: without its rows, and for credits given after the rollback, net revenue is too high.

### Net revenue: the figure (net revenue, PR 3.1)

Two reads of the facade, both of the orders **paid** in a period and of the period before, a platform
admin only. The dashboard asks for them by name (`net-revenue`, `commission`;
`docs/modules/dashboard/notes.md`). The rule is `domain/net-revenue-figure.ts`.

| Read                             | Keys                                                                                                                | Answers                                                                                                                                             |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `marketplaceNetRevenueBreakdown` | `commission-payouts.settlement.view`, `reporting.delivery-report.view` and `promotions.promotion.manage`, all three | the seven parts, the total, the take rate, the coverage with its reasons, the credits given without an order, the deliveries with an estimated cost |
| `marketplaceCommission`          | `commission-payouts.settlement.view`                                                                                | the commission and of how many orders it is known; no other part, reason or name of a missing part                                                  |

- They are two use cases, not one answer with fields taken out, so the gate itself keeps the rest from
  a viewer without the three keys (the Viewer role, for one).
- **Total** = commission + delivery result - discounts - cashback and credits - refunds - fees - lost
  disputes, over the `counted` orders. The five costs are sent as positive amounts. Before GST on
  Mondapac's own fees and costs. An order that does not count is left out whole, with its GMV.
- `cashbackAndCredits` holds the orders' cashback and the credits **given** in the period without an
  order, less what was taken back. The credits are also answered apart (`creditsWithoutOrder`), and
  are a cost of a period with no orders too.
- **Take rate** = total ÷ GMV without GST of the counted orders; null with no sales.
- **No amount** (`withheld`), in this order of reasons:
  1. `history-not-loaded`: `net-revenue` has not ended (all seven parts are in `missing`), or
     `referral-credits`, `admin-credits` or `points-credits` has not, or refused a credit (`cashbackAndCredits`). A
     refused credit is in no count, so nothing else would show it; see the backfill above for the
     repair. A refused order is `waiting` and shows in the coverage.
  2. `ledger-not-ready`: the week of matching ledger (FE-066), as for the seller's net earnings.
  3. `too-few-orders`: under 80% (`MIN_COVERAGE_BP`) of the period's orders, or of their GMV, counts.
     The GMV is the larger of the orders' own and the sales facts', which know an order before it is
     read here.
- The coverage is answered in every state. The change against the period before needs both whole.
- The commission read takes every order whose commission is known, also one that waits for a fee, so it
  can differ a little from the breakdown's row. The panel never shows the two side by side.
  It waits for all four histories too; showing it earlier is deferred
  (FE-20261225-commission-without-credit-history).
- `estimatedDeliveries` is every estimate of the period's days less those of the orders left out. Read
  only when an amount shows, so at most a fifth of the orders' ids are fetched.
- PR 3.2 draws it and removed the five-part figure of dashboards v2 (`finance.kpis.net`,
  `marketplaceNetRevenue`), which only ever had the commission. For the deploy order see
  `docs/modules/dashboard/notes.md`.
- No highlight tile and no export carries net revenue. One that does takes the three keys.

## Event worker and nightly reconcile (PR 10b)

- Subscriptions (`presentation/subscribers/report-facts.subscriptions.ts`, `reporting.inbox`):
  `ordering.order-paid.v1` and `ordering.order-cancelled.v1` (every seller order of the order),
  `ordering.order-shipped.v1` and `ordering.seller-order-delivered.v1` (that seller order),
  `ordering.refund-succeeded.v1` (that refund). Each hands the ids to `reporting.record-report-facts`
  (rule `system`), which reads the facts again from ordering's reporting facade and catalog's
  `offerPrimaryCategories` before any unit, then records them in one `runOnce` unit with
  `isolation: 'serializable'` (Mojtaba F1 of PR 9).
- A seller order that was never paid is not recorded: it counts in no rollup.
- An Offer catalog cannot place goes to `UNKNOWN_CATEGORY`; the part of a refund its lines do not
  cover goes there too, with 0 units, so goods by category always add up to the fact's goods.
- `reporting.reconcile-facts` (job, daily): reads every seller order and refund with an instant in
  the last seven days (`sellerOrdersChanged`, `refundsSucceeded`, pages of 100) and records them in
  serializable units of at most 25 facts (timeout 15 s), each seller day rebuilt once per unit and
  facts written in id order. A unit that keeps conflicting is tried again after a pause; a batch
  that fails otherwise is retried one fact at a time, the facts still refused are logged by id
  (`reporting.fact-write-failed`) and skipped, and the run then fails so the scheduler reports
  it. A cursor that does not move on, or more than 10,000 pages, stops the run. It also catches what no event names:
  an on-time promise that passed, a product moved to another category.
- A seller order's instants only go from unknown to known, so an older read written after a newer
  one keeps what is stored (`keepKnownInstants`; Hassan, PR 10b finding 1): an event's facade read
  happens before its unit, so two deliveries of one seller order can write in the other order.
- Migration `20261122200100_reporting_refunds_seller_order_index` adds
  `refunds (market_id, seller_order_id)` for the check below (Mojtaba, PR 10b finding 1).
- `putSellerOrder` also refuses a seller order whose refund, recorded before it, names another
  seller, order or currency (Hassan, PR 9 re-review).
- Rule to revisit: if ordering ever clears an instant (a shipment undone, for example), reporting
  keeps the stored one until `keepKnownInstants` learns that case. Amounts are not merged: ordering
  does not change goods or shipping after payment (Hassan, PR 10b re-review).

## History backfill (PR 12)

- `reporting.backfill-history` (job, every 5 minutes and at worker start; use case of the same name,
  rule `system`): reads every seller order and refund with an instant before the moment the backfill
  first started (the window `[history, until)`), in id order, pages of 100, through the same page
  writer as the nightly reconcile (`writePage`: units of 25, conflict pauses, facts that still fail
  logged by id as `reporting.fact-write-failed` with the job and kind). Facts after `until` come
  from the event worker and the nightly reconcile.
- Progress: `reporting.backfill_progress` (migration `20261122220000_reporting_backfill_progress`),
  one row per Market and kind (`seller-orders`, then `refunds`), both created in one unit at the
  first start so they share `until`. Each row holds the id cursor `after` of the last page saved,
  `pages`, `failed_facts` and `finished_at`. The cursor is saved in its own unit after each page,
  so a run that fails, stops or times out goes on from the last page saved. The application role
  may update only the cursor columns.
- Each run writes at most 20 pages (2,000 facts) and starts no page after 60 s on the injected
  clock, one page after the other (`maxRunMs` 180 s, so the worker's long-job lane stays free for
  imports and reindexes; Mojtaba, PR 12 finding 1). Once both kinds are finished, a tick only reads
  the progress rows.
- Idempotent: every fact write replaces, and `advance` moves the cursor only from where the run read
  it (and only while unfinished), so a late run that overlaps another writes one page again at most
  and then stops (at READ COMMITTED the second UPDATE waits on the row and re-checks its WHERE).
- A failed read, or a fact that failed for a reason that may pass (a conflict after every round, a
  timeout, a lost connection), stops the run before the cursor moves, so the next run writes that
  page again (Hassan, PR 12 M1). A fact the recorder refuses (another currency, goods that do not
  add up, a changed identity), or that the database refuses (SQLSTATE class 22 or 23, Prisma
  P2000, P2003, P2004, P2011; Mojtaba, PR 12 re-review), is counted in `failed_facts` and passed
  over, and the run fails so the scheduler reports it. A fact that keeps failing in a way that may
  pass (logged with `refused: false`, every run) holds the backfill at its page: look it up by id
  in `reporting.fact-write-failed`.
- Recovery for a refused fact older than the reconcile's seven days, or to run the backfill again
  after a recorder fix: an operator deletes the Market's sales rows of
  `reporting.backfill_progress` (`seller-orders`, `refunds`, `delivery`, `buyer-first`, `tax-sales`
  and `tax-refunds`; the `ledger` row has its own reset, below) as the migration role (all six, so the
  kinds keep one window end); the next tick starts again with a new `until`. There is no admin screen for
  this yet (FE register, «پیشرفت backfill گزارش در پنل ادمین»).
- The nightly reconcile's counter is now `failedFacts` (it always counted facts, not batches).
- Follow-up (Hassan, PR 12 L3): `isFactRefusal` treats any `RangeError` or `TypeError` as a
  refusal; a reporting-owned refusal error class would keep a future programming error from being
  passed over (FE register, «خطای ردّ ویژهٔ reporting»).

## Delivery method and state (dashboards v2, phase 1, PR 3)

- `seller_orders.delivery_method` (pickup, instant, same_day, scheduled; CHECK) and
  `seller_orders.delivery_state` (`VARCHAR(3)`, 1 to 3 capital letters or digits; CHECK, and only with
  a method), migration `20261124010000_reporting_seller_orders_delivery`. Attributes of the fact,
  not rollup keys: no rollup or index changes. The application role may UPDATE both (they are
  measures of the fact, not its keys).
- Unknown is NULL, the same as `shipped_on_time` (no sentinel such as `UNK`): a delivery placed
  before quotes were kept (delivery models, package 5), a quote shipping no longer holds, a seller
  without an approved pickup postcode, or a postcode in no configured range. A NULL method only
  marks a row recorded before the columns.
- Sources: ordering's reporting facade now gives `deliveryMethod` and `deliveryQuoteId` (shipping's
  quote id, a plain id). Shipping's new `SHIPPING_REPORTING_FACADE.deliveryRegions` (use case
  `shipping.delivery-regions`, rule `system`, at most 100 quotes and 100 sellers) reads the quote's
  `dropoff_postcode`, or for a pickup the seller's approved pickup postcode (sellers'
  `pickupPostcodes`, now also answering the system actor as `sellers.pickup-postcodes-system`), and
  maps it with the Market's `shipping.postcodeRegions`. Only the region code leaves shipping:
  reporting never receives, logs or stores a postcode, an address or ship-to ciphertext.
- `shipping.postcodeRegions` is Market configuration (`platform/market-config/postcode-regions.ts`):
  closed ranges per region code; a postcode matches a range of its own length; ranges of one length
  must not overlap; every code must be in `customers.address.regions`. AU has the main Australia Post
  ranges (border postcodes go to the range's state, repo register FE-20261123-au-postcode-state-table); the synthetic Market has
  its own. No country is named in code.
- Once known, a state is kept as first recorded (`keepKnownInstants`): a later read may no longer
  know it (shipping removes a buyer's expired quotes 24 hours later) or may give the store's new
  region after a move. The method is ordering's and never changes. A state that stays unknown
  because the quote was removed before the first record: repo register FE-20261123-delivery-region-at-checkout.
- All three writers fill the columns (the event worker, the nightly reconcile, the history backfill),
  since they share `ReportSources.sellerOrders`. A shipping failure fails the read like a catalog
  failure: the delivery or the page is tried again.
- Rows recorded before the columns: the backfill's third kind `delivery` (after `seller-orders` and
  `refunds`; the kind CHECK of `backfill_progress` allows it). It walks reporting's own
  `seller_orders` of the Market with `delivery_method IS NULL` by `(market_id, seller_order_id)`
  (primary key), pages of 100, records each page again through the same writer, and saves its
  cursor after each page, so it resumes after a stop. Every fact it writes gets a method, so the pass
  ends even when the state stays unknown. On a Market whose backfill finished before this PR, the
  first tick adds the `delivery` row (with its own `until`, which the pass does not use). The reset
  procedure above deletes it with the other sales rows. The CHECK swap keeps every kind before it
  (`seller-orders`, `refunds`, `ledger`) and adds `delivery`.

## Buyer-first flags (dashboards v2, phase 2: new and returning customers)

- `seller_orders.buyer_first_order` and `seller_orders.buyer_first_with_seller` (booleans, NULL =
  unknown), migration `20261124020100_reporting_seller_orders_buyer_first`; CHECK
  `seller_orders_buyer_first_check` (both or neither, only with `paid_at`, a first order is the
  first with its seller). Attributes of the fact, not rollup keys: no rollup or index changes. The
  application role may UPDATE both.
- Source: ordering decides them once, in the unit that confirms the payment, from its own claim
  tables (`docs/design/data/ordering.md` 3.16), and its reporting facade gives `buyerFirstOrder` and
  `buyerFirstWithSeller`. Reporting never receives, stores or logs a customer or account id (a test
  checks that no reporting column names one); the dashboards count new and returning customers from
  the flags alone (a customer is new in a period if their first paid order is in it).
- Once known, the flags are kept as first recorded (`keepKnownInstants`): a later read never
  rewrites a past order's new-or-returning customer. The recorder refuses contradictory flags
  (`checkedBuyerFirst`), as the CHECK does.
- Unknown (NULL): unpaid; paid before ordering recorded the flags and not seen by ordering's
  migration backfill (an order paid by the previous release during the deploy) and not yet filled
  by ordering's release step (`scripts/db/ordering-buyer-first-backfill.sql`, run once after the
  deploy; ordering data 3.16); or recorded here before the columns. Reporting does not re-read a
  row its `buyer-first` pass already walked: if the ops script filled flags after that pass
  finished, delete the Market's `reporting.backfill_progress` row of kind `buyer-first` (migration
  role) and the next tick walks the still-unknown rows again (known flags are kept). Until then such
  a row counts as neither new nor returning.
- Rows recorded before the columns: the backfill's fourth sales kind `buyer-first` (after
  `seller-orders`, `refunds` and `delivery`; the kind CHECK of `backfill_progress` allows it). It
  walks reporting's own paid `seller_orders` of the Market with `buyer_first_order IS NULL` by
  `(market_id, seller_order_id)`, pages of 100, records each page again through the same writer and
  saves its cursor after each page; a row ordering cannot tell stays NULL and the pass moves on, so
  it ends. On a Market whose backfill finished before this PR the first tick adds its row. The
  reset procedure above deletes it with the other sales rows.

## Admin KPIs (phase 5, PR 14)

`GET dashboard/admin/kpis?period=today|7d|30d|month` (default `7d`; any other value or key is
`validation.failed`). The dashboard composes two reporting reads and leaves out a section the
viewer has no key for; one that fails or takes over 1.5 s answers `status: error` and the other
still answers.

- `reporting.view-marketplace-operations-kpis` (key `ordering.order.view`): paid orders, cancelled
  and the cancel rate, shipped and the on-time rate, refund count. No money.
- `reporting.view-marketplace-finance-kpis` (key `commission-payouts.settlement.view`, the ledger's
  finance key; a dedicated key is FE-068; every role granted the ledger now also sees marketplace GMV, and the two cannot be granted apart: Hassan's note, 22 Nov): GMV with and without GST (goods only, shipping apart),
  refunded goods on their refund day (positive, never lowers GMV), refund rate, net sales (GMV minus
  that range's refunds) and the average order. Net revenue and take rate wait for a week of matching
  ledger (FE-066).
- Both: a platform admin acting as themselves only (`access.denied` for a seller, an acting-as
  session or a customer). Each answers the period, the previous period of the same length (for
  `month`, the same number of days from the first of the previous month), one point per day of both
  for the dashed line, a change per number and when the newest rollup row was rebuilt ("updated N
  min ago").
- "Today" and every day are the Market's days (zone from Market configuration), never UTC.
- Money is minor units as strings with the Market's currency (the only currency read, FE-069).
- Rates are basis points. A change is a percentage in basis points of the previous value, or `na`
  when the previous value is zero or below 5 orders, 5 refunds or 100.00 of money. A rate's change
  is the difference in basis points (2.0% to 3.5% is +150), or `na` when a period has no rate or the previous period is below the same minimum bases.
- Cancel rate is cancelled on their cancel day ÷ paid on their paid day, so in a short period such as today it can pass 100%; a cohort rate is not built (Sajad's note, 22 Nov).
- Both sections read "now" separately, so a request across Market midnight could show two different periods (`period.id`/dates are in each section).
- On time counts only shipped orders; an order unshipped past its promise is not in the rollup yet,
  so the figure can read better than the truth (FE-067).
- One grouped read per range of `daily_seller_sales`, summed over sellers in the database, in one
  read-only unit (ADR-0025). No cache (FE-070 when it is needed).
- No table, migration or permission is added.
- Order flow card (phase 5, part 2): the operations answer also carries `ordersDelivered`
  (`daily_seller_sales.orders_delivered`). The admin card shows paid, shipped and delivered as a
  funnel of the period's own counts, plus cancelled (with the cancel rate) and refund counts. It is
  not a cohort: an order paid before the period and shipped in it counts as shipped, so the
  percentages are approximate (FE-147). It needs only `ordering.order.view`.
- Top sellers card (phase 5, part 2, PR 2): `reporting.view-marketplace-top-sellers` (key
  `commission-payouts.settlement.view`, platform admin only) reads the five sellers with the most
  GMV in the period from `daily_seller_sales` (one grouped read, ties by seller id) with orders,
  on-time rate and refund rate (refunded goods ÷ GMV of the range). The dashboard joins the public
  store name from `sellers.sellerSummaries`; a name that cannot be read shows "Unnamed store" and the
  money still shows. Store links need `sellers.seller.view`.
- Top categories card (PR 3): `reporting.view-marketplace-top-categories` (same key) reads the five
  categories with the most goods sold from `daily_category_sales` (every seller summed), gross of
  refunds (the card says so). The dashboard joins names from `catalog` `categoryTree`; the nil UUID
  (goods whose category could not be read) and a deleted category show as "Uncategorised".
- Change per category (Analytics > Sales, PR 2): each row also has `previousSalesWithTax`, the SAME
  category in the period before (`categorySalesOf`, at most five ids), not that period's own top five;
  `other` is both periods' total (`categorySales` of every category) less the rows, null when neither period sold
  anything outside them. Four statements in one read-only unit on `daily_category_sales`, scoped by
  Market, tenant, currency and days; no migration. The unit has no snapshot (ADR-0025), so a remainder
  below zero is read as none. Before this the answer had the five rows only, so the donut's Other was
  never drawn and every share was a share of the five.
- Marketplace health card (PR 4): the operations answer carries `sellersWithOrders` (sellers with a
  paid order in the period, from `daily_seller_sales`). The dashboard adds a `health` section from
  two owners' work-queue counts with the caller's context: listings with a lapsed certificate
  (`catalog.claimsWithoutCertificate`, key `catalog.product.view`, shown as an incident when above
  zero) and sellers in the health queue (`sellers.unhealthySellers`, key `sellers.seller.view`).
  Each count is under the 1.5 s limit and answers `error`, never zero, when it fails. The percentage
  of verified halal listings, sellers with orders out of approved sellers, out of stock everywhere
  and products missing details need new owner counts (FE-148, FE-149). The KPI strip loads only for
  a session with the orders or the money key, so the card needs one of them too (FE-150).

## Ledger facts, net revenue and net earnings (dashboards v2, phase 1, PR 4)

- What reporting reads: `COMMISSION_PAYOUTS_REPORTING_FACADE`
  (`commission-payouts/contracts/commission-payouts-reporting.facade.ts`), rule `system`, not over
  HTTP, read only: `ledgerReportEntries` (the rows of at most 100 seller orders) and
  `ledgerEntriesRecorded` (rows recorded in a window, keyset by entry id, at most 500). Only the
  kinds `commission`, `refund-commission`, `cashback-seller`, `refund-cashback-seller`,
  `commission-tax` and `refund-commission-tax` (ADR-0073; written since tax section PR 3.4, once Mondapac is registered), and only
  ids and money: entry, seller order, seller, kind, amount, base, currency, occurred at.
  No order, line, rate, source (refund, credit), customer or name.
- Worker: `commission-payouts.ledger-recorded.v1` (subscriber `reporting.ledger-recorded`, inbox)
  hands the posting's seller order to `reporting.record-ledger-facts`, which reads every reportable
  row of that seller order again (not only the posting), then records them in one `runOnce` unit,
  serializable. A redelivery is stopped by the inbox; a late or repeated event of the same seller
  order writes nothing new.
- Facts: `reporting.ledger_entries` (migration `20261123120000_reporting_ledger_facts`), one row
  per ledger row, insert-only (no UPDATE grant), amounts as stored (never negative, the kind gives
  the direction), `market_day` of `occurred_at` in the Market's zone. A row read again that differs
  from the stored one throws `ReportingLedgerConflict` (never overwritten); a row in another
  currency, or malformed, is a `RangeError`. Rollup: `reporting.daily_ledger`, one row per Market
  day, seller, currency and kind (entries, distinct seller orders, amount, base), rebuilt per seller
  day by delete and insert (no UPDATE grant), like the sales rollups.
- Backfill: `reporting.backfill-ledger` (job, every 5 minutes and at worker start) reads every
  reportable row recorded before its own first start, pages of 200, at most 20 pages or 60 s a run,
  cursor on the `ledger` row of `reporting.backfill_progress` (its own `until`, apart from the sales
  kinds; the migration adds the kind to the CHECK). Same rules as the sales backfill: a failed read
  or a write that may pass stops before the cursor; a refused row is logged
  (`reporting.fact-write-failed`, `kind: ledger`), counted and passed over. Reset: delete the
  Market's `ledger` row as the migration role. There is no nightly ledger reconcile (FE-170).
- Net revenue: replaced by "Net revenue: the figure" above (net revenue, PR 3.2). The ledger still gives
  the commission of a seller's net earnings.
- Seller net earnings (`reporting.view-seller-net-earnings`, key `commission-payouts.earnings.view`,
  the session's seller only, allowed while not approved like its ledger): commission base of the
  range's goods − base of its seller-borne refunds − net commission − net seller cashback − net tax on
  the commission. A refund
  the platform bears takes nothing from the seller, so it is not in it; delivery fees are not
  goods and are left out. The base uses the ledger's provisional GST until the tax module gives each
  line's tax, so it can differ slightly from GMV without GST of the sales rollups.
- Readiness ("one week of matching ledger", design: FE-066 of the dashboards upgrade): ready when
  the ledger backfill has finished without refusing a row (`failed_facts = 0`, else
  `backfill-refused-rows`: a refused row is a hole the days may not show), at least
  `READINESS_MIN_MATCHED_SELLER_ORDERS` = 7 seller orders matched across the window (else
  `insufficient-activity`), AND each of the 7 Market days ending yesterday matches. The minimum is
  one a day on average: an empty week matches trivially (0 = 0) and proves nothing, while seven
  matched orders show the subscriber kept up on real traffic. A quiet Market keeps the figures
  withheld (fail-closed) rather than showing them unproven; the constant is in `domain/ledger.ts`.
  The match: every
  seller order the sales facts hold as paid that day with goods above 0 has a `commission` fact that
  day, and every seller order with a `commission` fact that day is held as paid that day (or held as
  never seen paid, a seller order first read after it was cancelled). Chosen over "the subscription
  has been live 7 days" because it detects a lost event, a failed backfill page and a day-boundary
  bug, and it needs no new state. Amounts are not compared: the ledger's base uses the provisional
  tax rate, the sales facts the line's tax. Today is never in the window (rows still arriving). Both
  reads answer the figure as null until ready; the admin answer carries the day counts, the seller
  answer only the flag. The readiness checks the `commission` rows only: `refund-commission` and
  the cashback kinds are trusted to travel with them (same ledger table, same event, same
  backfill), so a lost refund or cashback row is not detected by it (the reconcile, FE-170, would).
- Tax on the commission (ADR-0073 decision 7): never Mondapac's income. Net revenue reads `commission` and
  `refund-commission` by name (`facade-order-net-revenue-sources.ts`, `prisma-order-net-revenue-store.ts`),
  and the readiness counts `commission` rows only, so neither moves when a tax row arrives.
- Indexes and growth (Mojtaba, PR 4 review): the backfill pages commission-payouts' ledger by
  `(market_id, id)`; that ledger has no such index today, so its next migration (in its own module)
  should add `(market_id, id)` before the history grows. `reporting.ledger_entries` needs no
  partitioning below about 5M rows; above that, partition by `market_day` month.
- The readiness reads filter by Market, tenant and currency (the known-unpaid lookup too) and
  dedupe the commission (seller order, day) pairs in memory, with no `DISTINCT` in the query.
- The read takes a range of Market days (at most 13 months, ending today at the latest) and is
  on the KPI facade (`sellerNetEarnings`) for PR 8. No HTTP
  endpoint yet.
- Deferred from the PR 4 review: a shared `sessionSellerOf` in `platform/authz` (FE-171) and a
  boundaries rule that lets only `modules/reporting` import `COMMISSION_PAYOUTS_REPORTING_FACADE`
  (FE-172; today the facade's rule `system` is the control, tested per use case).

## Custom range and daily export (dashboards v2, PR 5)

- Every KPI read (admin `dashboard/admin/kpis`, the four marketplace reads behind it, seller
  `reporting/seller/kpis`) takes a preset `period` or a custom range `from` and `to`: Market days
  `YYYY-MM-DD`, both included, `period` absent or `custom` (`domain/period.ts`,
  `parsePeriodQuery` for the shape, `resolvePeriodRequest` on the Market's today).
- Rules: real calendar days (2026-02-30 is `format`), `from` not after `to` (`after-to`), `to` not
  after the Market's today in the Market zone (`future`), and at most 13 calendar months both ends
  included: `from` is no earlier than `to` minus 13 months plus one day, a month end clamped
  (31 March gives 1 March of the year before), so at most 397 days (`too-long`). Each is a 400
  `validation.failed` with `details.fields` `{ path, code }`.
- The previous period of a custom range is as many days just before `from`; `period.id` is
  `custom`. The admin dashboard checks the range once through the facade's `resolvePeriod` (no data
  read) before it asks any section, so a future range is one 400, never a section `error`.
- Exports: `GET reporting/admin/daily/export` (`reporting.export-marketplace-daily`: keys
  `commission-payouts.settlement.view`, `ordering.order.view` and the new
  `reporting.marketplace-report.export`; a platform admin acting as themselves) and
  `GET reporting/seller/daily/export` (`reporting.export-seller-daily`: `ordering.seller-order.view`
  and the new seller key `reporting.seller-report.export`; the session's own seller only, an
  unapproved seller denied). Query: `period` (admin default `7d`, seller `30d`) or `from`/`to`, and
  `format` `csv` (default) or `xlsx`; any other key, `sellerId` included, is `unknown-field`.
- The file is the shared list export's (`platform/list-export`): CSV in UTF-8 with a byte order
  mark, a header row, CRLF, the formula guard on every text cell; XLSX with every cell as text. One
  row per Market day of the range (a day with no fact is zeros), ISO days, money as minor units
  with the currency in its own column. A safe-integer amount is written as a number so a negative
  net is not quoted as a formula. The admin file: GMV with and without tax, refunded goods
  (positive, on the refund day), net sales and the order counts; the seller file: the figures of
  its KPI cards.
- Each download writes one audit row (`reporting.marketplace-daily.exported`, target
  `marketplace-daily`; `reporting.seller-daily.exported`, target the seller) with the period kind,
  the range as the instants of its first day's start and of the day after its last in the Market
  zone, the days, the format and the row count; never a figure. The rows are read and the audit
  row written in one read-write unit (READ COMMITTED), so a refused audit row sends no file
  (`access.unavailable`). No step-up and no rate limit: the files hold daily sums only (FE-178).
- Reads: admin, the existing grouped `daily_seller_sales` read by `(market_id, market_day)`; seller,
  `findMany` on `(market_id, seller_id, market_day)` with `tenant_id` and `currency`. At most 397
  days. No table, migration or index is added.
- The net earnings read of PR 4 (`sellerNetEarnings`)
  checks its `range` by the same rules (`checkDayRangeFields` calls `parsePeriodQuery` and
  `resolvePeriodRequest`), and its refusal names the fields too; `MAX_RANGE_MONTHS` has one
  definition, in `period.ts`.
- Days are the Market's, not the seller's own zone (FE-179). Only the daily series is exported
  (FE-180).

## Admin KPI and finance additions (dashboards v2, phase 1, PR 6)

The dashboard composes these into `GET dashboard/admin/kpis` (docs/modules/dashboard/notes.md).
Days are the Market's days (its IANA zone), the period is the existing `period` query (`today`,
`7d`, `30d`, `month`). Rates are basis points (1320 is 13.2%), rounded half up, null when the
denominator is 0.

- Net revenue and take rate: no longer part of the finance answer; see "Net revenue: the figure".
- Orders by status (`reporting.view-marketplace-order-status`, key `ordering.order.view`, platform
  admin acting as themselves, counts only): the seller orders with `paid_day` in the period
  (`seller_orders` only, Market currency), each in one bucket by where it stands now, by priority
  cancelled (`cancelled_at` set) > refunded (not cancelled, at least one succeeded refund in
  `refunds`, partial or whole) > delivered > shipped (not delivered) > to ship. The buckets add up
  to `paid`; `cancelledRateBp` and `refundedRateBp` are of `paid`. The answer carries the period's
  instant window (`windowOf`: start of its first Market day to the start of the day after its
  last) for the dashboard's dispute rate.
- Query shape (Mojtaba): four `count`s of `seller_orders` on `(market_id, paid_day, seller_id)`
  with the state columns filtered on the rows; one `groupBy seller_order_id` of `refunds` with
  `refund_day >= range.from` on `(market_id, refund_day, seller_id)` (a refund is never before its
  payment, so none paid in the range is missed); then the states of those seller orders paid in the
  range by primary key, 5 000 ids per `IN` list. No join, no raw SQL. The refunds read grows with
  the refunds since the range's first day (at most 13 months of them).
- Measured (Mojtaba's review, 1.2 M seller orders, 40 k refunds, 200 k listings with 600 k variants;
  plans in the design folder's `shots-build/pr6-admin-kpis/query-plans.md`): a whole admin
  dashboard load of a 30-day period takes about 0.4 s, 25 statements through the 10-connection
  pool, every section well inside its 1.5 s limit, so no index was added. The counts read the heap
  (a covering index is FE-20261124-seller-orders-covering-index), the out-of-stock count is a NOT EXISTS anti join (partial index
  FE-20261124-offer-variant-in-stock-partial-index), and a `first_refunded_at` column would replace the refunds read (FE-20261124-reporting-first-refunded-at). The read-only
  unit opens no transaction, so the counts are separate snapshots and may drift by a few orders.
  A derived bucket that drifts below zero is clamped to 0 (`orderStatusOfDrifted`) and logged as
  `reporting.order-status.drift-clamped` with the shortfall per bucket and `paid` (counts only); the
  answer is never an error for drift (Mojtaba's ruling). `orderStatusOf` stays strict for a
  consistent set.
- Same-day share (`sameDayShare`): seller orders paid on a Market day of the period (`paid_day`, the
  Market's zone) whose buyer chose `delivery_method = 'same_day'` (#1310), ÷ every seller order
  paid in it, cancelled and refunded ones included; basis points. Below 5 paid (`MIN_COUNT_BASE`)
  it is `{status: 'not-enough-data', paid, minimum: 5}`. While a paid seller order of the period
  has no method yet (recorded before the column, until the backfill's delivery pass) it is
  `{status: 'not-available', reason: 'method-unknown', unknownMethod}`, never a share that counts
  it as not same-day. It comes from the same read as `paid` (a `groupBy delivery_method`), so it
  adds no statement (measured in query-plans.md: not slower than the old count, 13 months 115 ms).
- Supply and health numbers come from their owners' facades, counts only, each a new use case with
  a permission rule, platform admins acting as themselves, in one read-only unit, `access.unavailable`
  when the dashboard stopped waiting or the store failed:
  - `search.count-live-listings` (key `catalog.product.view`): active listings = documents of
    `search.offer_documents` in the Market (published, listed, the seller may sell: what a shopper
    can find); out of stock = those with no `offer_variant_documents` row in stock (inventory's
    `in-stock` or `low`). Out-of-stock rate = out of stock ÷ active, computed in the dashboard. Two
    counts side by side with no transaction, so a write between them can move them slightly.
  - `certification.count-expiring-certificates` (key `certification.seller-certificate.view`):
    approved seller certificates whose validity boundary is after now and no later than the start
    of the Market day after the 30th Market day from today (`expiringWindowEnd`), on the partial
    index `seller_certifications_market_id_approved_boundary_at_idx`. Product certificates are not
    counted yet (FE-20261124-admin-expiring-product-certificates).
  - `commission-payouts.count-payout-holds` (existing, key `commission-payouts.settlement.view`):
    the active holds. Their amount is `not-available` (`not-recorded`): a hold carries no amount and
    no module records what it keeps (FE-20261124-admin-payout-hold-amount).
  - `commission-payouts.count-disputes-opened` (key `commission-payouts.dispute.view`): chargebacks
    (not a Stripe inquiry) opened in the window, on `dispute_cases_bucket_idx` with all five buckets
    listed. Dispute rate = chargebacks opened in the period ÷ seller orders paid in the period (a
    case is per order, the denominator per seller order, as the KPI defines it).

### Buyer-first flags: rules for what reads them (Hassan, 24 Nov 2026, PR 1323)

`seller_orders.buyer_first_order` and `buyer_first_with_seller` sit beside the order ids, and a seller
knows the buyer behind each of its own orders. Hard rules for the dashboards that read them (the
new/returning card, phase 2 cards PR):

- Seller-facing counts use `buyer_first_with_seller` only. `buyer_first_order` appears only in
  admin Market-wide totals, never in a seller's view (it would tell a seller that a named buyer has
  bought elsewhere).
- Counts below a minimum group size (5, to be confirmed by the product owner) are hidden on any
  section that breaks down by seller.
- A per-order flag never appears in an order detail, a list or an export.
- The reads return counts only. The flags are statistics: never an input to a promotion
  eligibility, fraud or access decision (a buyer can look new again with another account).
- Erasure and retention: both claim tables (`ordering.buyer_first_orders`,
  `ordering.buyer_first_seller_orders`) hold the same account id as `orders.account_id`; list them in
  the retention inventory. Their foreign keys are `ON DELETE RESTRICT`: an order-pruning job must
  delete the claims first (it needs a DELETE grant), and deleting a claim would make a later order
  wrongly "first".

## Shopping funnel: nightly engagement snapshot (dashboards v2, phase 2)

- Population (phase plan, one population): signed-in customers who have not switched
  personalization off. engagement records an account's behaviour only while its switch is on and
  deletes it in the same unit when it is switched off, so every account with an event of the day is
  in the population. Guests are never counted. Steps, each a count of distinct accounts of the Market
  day that did the step AND every step before it: viewed a product (`product-viewed`), added to the
  cart (`added-to-cart`), placed an order (an `ordering.orders` row created that day: there is no
  checkout event), paid (one of those orders confirmed). An account that orders the day after it
  viewed is not in either day's checkout step.
- `reporting.snapshot-daily-engagement` (job, hourly; the scheduler has no wall clock): for each
  Market day of the last 28 that ended at least 2 hours ago in the Market's zone (the 30-minute
  payment window plus a margin) and has no row, reads ordering's `checkoutsStarted` (accounts with an
  order in the day, each with a paid flag, at most 5,000) and hands it unchanged to engagement's
  `shoppingFunnel` (rule `system`), which matches it against its own population and answers four
  counts. The row is written once by the hourly job, at least 2 h after the Market day ends, and
  never changed. A day an owner cannot count is logged by day and reason and retried next run; the
  run then fails so the scheduler reports it.
- Over a cap (Mojtaba L1): a day with more than 5,000 checkout accounts (ordering) or more than
  100,000 accounts in a step (engagement) is not written, never written short. The adapter marks
  such a failure `overCap`, and the job asks that day only once per worker process (an in-process
  set; a restart tries it once more), so it does not rescan it every hour; later runs report it as
  `cappedDays` in their summary log. What to do at the cap: page `checkoutsStarted` by account id
  (keyset) and sum the checkout and paid steps over the pages (they add up over disjoint sets of
  accounts), and count the viewed and carted steps in SQL (`count(DISTINCT account_id)`) instead of
  reading the ids (FE-20261125-reporting-funnel-checkouts-paging). Then backfill the capped days
  while they are inside the 28-day look-back.
- Tenant (Mojtaba L2): engagement's `accountsWith` filters by Market only, like every other read of
  `behaviour_events`; the table key and the reads take no tenant until tenants become real
  (FE-20261125-reporting-funnel-tenant-scope).
- Ordering of the purge: the hourly job writes a day once, at least 2 h after it ends; engagement's purge
  deletes guest behaviour after 30 days and account behaviour after 12 months, and the look-back (28
  days) stays inside both, so the behaviour of a day is still there when its row is written (guests
  are not in the funnel today; the window keeps room for a later guest-inclusive count).
- Privacy (for Hassan to confirm): the table holds counts per (Market, day) only, no account, guest,
  offer or seller column (the reporting-facts db-spec scans for such columns). The account ids of
  the checkouts exist only inside one call of `FacadeEngagementSources` (from ordering's facade to
  engagement's), never stored, logged or returned. The application role has SELECT and INSERT only,
  so an opt-out or an erasure never needs to touch reporting, and the counts of past days survive it
  (db-spec `reporting-engagement`). Only `FacadeEngagementSources` calls the two facade methods that
  carry the ids (contract spec `funnel-account-handoff`). The read hides a step under 5 customers
  (and every step after it, so a hidden count cannot be worked out from a rate in the same answer)
  and answers `not-enough-data` below 20 viewers (phase plan's minimum of 20 shoppers). Marketplace
  totals only, admin only.
- Residual risk (Hassan L1, accepted): the suppression protects a single answer only. Differencing
  two overlapping custom ranges (for example days 1 to 30 and days 1 to 29) can recover one day's
  count below 5. Accepted because the viewer already holds `ordering.order.view` and so sees
  order-level data, which tells more about a person than a daily count does. The funnel card's "?"
  help text (phase 2 cards PR) must not claim that small numbers are never shown; it should say that
  steps under 5 are hidden in each answer.
- Read: `reporting.view-marketplace-shopping-funnel`, key `ordering.order.view` (the same key as the
  other order-count sections; no new key), platform admin acting as themselves.
- Deferred: the seller's product funnel (FE-20261125-dashboards-seller-product-funnel), distinct
  customers over a whole period (FE-20261125-dashboards-funnel-distinct-over-period), paging past
  5,000 checkouts a day (FE-20261125-reporting-funnel-checkouts-paging), the tenant in the key and
  the reads (FE-20261125-reporting-funnel-tenant-scope), and the product owner's check that the
  privacy policy covers aggregate statistics (FE-20261125-legal-privacy-policy-aggregate-statistics).

### Reviews card (dashboards v2, phase 2)

`reporting.view-marketplace-reviews` (key `reviews.settings.view`, platform admin only) answers the
reviews of the last 30 Market days against the 30 before. Reporting stores nothing for it: it works
the two windows out in the Market's zone (`windowOf`, ADR-0005) and asks reviews'
`marketReviewCounts` (rule: the same key, platform admin) with the caller's context unchanged;
only counts come back (`FacadeReviewSources`). Reviews off in the Market is the `off` answer, not
an error. Below 5 reviews in the period nothing is shown, so a handful cannot be one person's
review. Hassan: counts only, no account, product or seller reaches reporting; overlapping custom
ranges do not apply because the window is fixed.

## Zero-result searches: nightly snapshot (dashboards v2, phase 2)

- Design choice (the simplest safe one): nothing about a person crosses a module. search notes,
  server-side in `search.search-products` when called by the storefront route, the folded text of a
  plain text search whose first page showed nothing, per UTC quarter hour (`search.zero_result_queries`,
  no session or account). engagement counts, inside its own module, the distinct signed-in customers
  with personalization on who searched a given text on a given day. reporting hands the texts from
  one to the other and keeps only texts and counts. Compared with #1328 no id passes through
  reporting at all: the hand-off is texts in, counts out.
- `reporting.snapshot-daily-searches` (job, hourly): for each Market day of the last 28 that ended at
  least 2 hours ago in the Market's zone and has no `search_snapshot_days` row, asks search's
  `zeroResultTexts` (the day's noted texts, at most 2,000, those noted in the most quarter hours
  first, so a flood of one-off texts cannot push out the texts many shoppers miss) and hands them to
  engagement's `searchShoppers`, which answers only texts searched by at least ten distinct customers
  that day (its own constant, not the caller's). The day row and the kept texts are written once, in
  one unit. A day with no qualifying text still gets its day row (`query_count` 0). A day over
  engagement's cap (100,000 text-account pairs) is asked once per process (`cappedDays`), like the
  funnel.
- Flag semantics: a search event of the day counts for a text when search noted that text as
  zero-result at least once that day. A text that found nothing in the morning and something after
  a product was published at noon counts for the whole day; the card's "?" should say "searches on
  days it returned no results".
- Suppression (Hassan's rule from the phase plan): a text is written only when at least ten distinct
  signed-in customers searched it that Market day; below ten its words never reach reporting (the
  engagement count drops it, `keptZeroResultRows` drops it again, the table CHECK refuses it).
  Over a period the read sums the kept days, so `searcherDays` is customer-days; a text ten people
  searched over a month but never ten in one day is never shown
  (FE-20261125-dashboards-zero-result-distinct-over-period). Guests are never counted (a new guest
  cookie would be a new "person"). search also never notes a text that may name or reach a person:
  more than 50 characters, an `@`, `://` or `www.`, or five digits or more in all (phone, order and
  card numbers, GTINs).
- Survives opt-out and erasure: rows are written once (SELECT and INSERT only) and name no one; a
  later switch-off deletes the behaviour in engagement and leaves the day's row (db-spec
  `reporting-zero-result-searches`).
- Only reporting's `FacadeSearchSources` calls `searchShoppers` and `zeroResultTexts`, and only the
  storefront route sets `noteZeroResult` (never the buyer assistant's facade, whose texts a model
  chooses): contract spec `zero-result-search-handoff`.
- Read: `reporting.view-marketplace-zero-result-searches`, key `catalog.product.view` (what shoppers
  miss is a catalogue gap; the same key as the live-listings health number; no new key), platform
  admin acting as themselves. Top ten by searches, then by text; `not-enough-data` when no text
  qualifies. The text is data: the admin card must render it as a plain text node, never HTML or
  markup and never a link (Hassan I4).
- `searches` counts every search of the text by the counted population (signed-in customers with
  personalization on) on each kept day, including searches of that day that did find something
  (the flag is per text and day, see above; Hassan I3). The DTO description says so.
- Both `daily_zero_result_searches.query_text` and search's `zero_result_queries.query_key` refuse,
  by CHECK, an `@`, `://` or `www.` (any case) as well as the length rule (Mojtaba L5, Hassan I1);
  the digit rule stays in the application.
- Accepted residual risks (PR 1342 review):
  - Hassan L1: a name or street address with four digits or fewer passes the text rules and can sit
    in search's notes for up to 35 days; it reaches reporting and the dashboard only when ten
    distinct signed-in customers searched that exact text on one day.
  - Hassan L2: many accounts or a botnet can fill a day with one-off zero-result texts and crowd the
    2,000-text read. The texts are taken most noted quarter hours first, and search keeps a small
    per-process recent-notes cache so a repeat in the same quarter hour does not reach the database
    (Mojtaba L1); a row-count alert on `search.zero_result_queries` comes with the monitoring work.
  - Hassan L3: the text is what clients typed; any text ten accounts report as searched on one day
    can show on the admin card. A control for an admin to hide a text is
    FE-20261125-dashboards-zero-result-hide-text.
  - Mojtaba 7: a day above engagement's cap (100,000 text-account pairs) is skipped (no day row);
    once it leaves the 28-day look-back it is lost for good. The covering index that would let the
    cap rise is FE-20261125-engagement-search-pairs-covering-index.
- Deferred: distinct searchers over a whole period
  (FE-20261125-dashboards-zero-result-distinct-over-period), the mock's "Top searches" card with a
  no-result share (FE-20261125-dashboards-top-searches-no-result-share), a 13-month purge of the rows
  (FE-20261125-reporting-zero-result-searches-retention).

## Discount cost (dashboards v2, phase 2)

`reporting.view-marketplace-discount-cost` (keys `commission-payouts.settlement.view` and
`promotions.promotion.manage`, both; a platform admin acting as themselves) answers the discount cost of a period for the admin dashboard. Nothing
is stored in reporting: it asks promotions' reporting facade (`PROMOTIONS_REPORTING_FACADE`,
`promotions.sum-discount-cost`) for the instants of the period's Market days and of the period
before (`windowOf`, the Market's zone, never UTC days), in the Market's currency, with the caller's
own context, so promotions checks the same key again. (Since marketing plan PR 0.8 the totals come
from reporting's own `discount_uses` once its backfill is done, see the next heading; this read
stays for the time before.) Two grouped reads (a group per
promotion with a use in the days, kind and status) over the partial index `promotions.redemptions_confirmed_idx`; a live read is cheap, so no nightly
snapshot was added. `domain/discount-cost.ts` checks that the shares and kinds add up (a mismatch
throws and the section answers `error`, never a guessed number), holds the amounts back below five
discounted orders, and gives the change with the money base of the other KPIs (100.00). A refusal
of the key from promotions passes through (the dashboard leaves the section out); any other failure
is `access.unavailable`.

Attribution: a discount counts on the Market day its order's payment was confirmed (the redemption's
`confirmed_at`, set by `ordering.order-paid.v1`), like GMV by paid day. A later refund or
cancellation after payment moves it from `amount` to `released` of the same period (the redemption
is released for the whole order), so an old period's cost can fall after the fact; the card shows
the figure as of now.

Privacy and residual risk: a kind used by 1 to 4 redemptions has every figure null, and `released`
is null for 1 to 4 orders, so one order's discount is not read off the card; below five discounted
orders the whole answer is `not-enough-data`. Differencing stays possible: a viewer who compares two
overlapping custom ranges, or the total against the kinds shown, can still narrow a small group down.
That is accepted, because the viewer is a platform admin who holds both the money key and promotion
management and can already see each promotion's spend in promotions; the hiding guards against a
glance, not against that viewer. The kinds' shares use the largest remainder (ties to the earlier
kind), so the shares shown add up to 10000 basis points.

## Analytics > Marketing (marketing plan PR 0.8, 2026-12-24)

Three sections, each with both keys `commission-payouts.settlement.view` and
`promotions.promotion.manage`, for a platform admin acting as themselves: `discount-cost` (above,
extended), `new-buyers` and `running-discounts`.

**The table.** `reporting.discount_uses` holds one row per discount and seller order it fell on
(columns: `docs/design/data/reporting.md`). There is no event to follow: promotions confirms a use
from the same `ordering.order-paid.v1` a worker here would get, so reporting could read too early.
Jobs read overlapping windows instead: every five minutes the last 3 hours, nightly the last 7 days,
both over orders paid or cancelled (promotions) and refunds that succeeded (ordering). A use is
therefore up to about five minutes late. A row is written once; a later read changes only `released`
and what refunds gave back, and never replaces a newer read (`read_at`).

**The backfill** (`backfill_progress` kind `discount-uses`) reads every older order once. An order
whose facts do not fit each other is logged by id, counted in `failed_facts` and passed over;
deleting the progress row after a fix reads everything again. While `failed_facts` is above 0 the
figures lack those orders and the answer does not say so
(FE-20261224-marketing-discount-uses-refused-orders). Until it is done, `discount-cost` falls
back to promotions' totals and says `refundsCounted: false`, and the figures of the other two that
need the table answer `preparing`.

**Which seller order a discount was on** comes from promotions' record. For orders before that record
only what is certain is filled: a seller's own promotion is on that seller's order, and an order of
one seller has one place. Anything else is one row of the whole order without a seller: its cost
counts, its sales do not, and the answer says so (`salesIncomplete`, or `sales: null`).

**The refund rule** is Net revenue's: a discount stays a cost less the part on the units given back by
refunds the seller bears. A refund the platform bears leaves it, and a refund of goods never gives a
delivery discount back. It lowers the day of the payment, not of the refund. A cancelled order gives
the whole discount back (`released`). Ordering keeps one discount per line, so between two
discounts of the same payer on one seller order the split follows their size; the sum is exact.
Each line is rounded down over all its returned units, so the total can differ from the ledger's
refund rows by a cent per line.

**New buyers.** Counted from `seller_orders.buyer_first_order`, each checkout once; the bar counts
seller orders, with those before the flag as `unknown`. "Bought again in 30 days" is ordering's
(`ordering.count-repeat-buyers`): two totals, so no customer enters reporting. Its group is as long as
the period and ends 30 days before the last complete Market day; the dates are always answered, also
when ordering cannot answer, or not within one second (`unavailable`), or the group is below five. The two figures of the
first-order discount are null only when it is off and unused in the period; switched off since, its
past cost still shows. The cost per new buyer leaves friend invite rewards out until marketing 3.3
(FE-20261224-marketing-new-buyer-cost-invites).

"Came by a friend's invite" (marketing plan PR 3.4, part 2) counts the new buyers whose first order has
the invite as its source: marketing's order sources of the period (PR 4.5), checked against
`buyer_first_order`, each checkout once, cancelled ones too, like the new buyers. A partner's code goes
first. 1 to 4 are held back in the answer, as on the card of the campaign links. Marketing checks its own key
(`marketing.campaign.view`): without it, without marketing in the Market or with nobody brought, the line
is absent (`null`); when marketing fails, takes over a second or has too many orders it is `unavailable`
and the rest stands. No migration; API before panel, and an older API simply shows no line. Accepted: when that card holds the
invites back to protect another small row, this count can still tell its number (never an amount) to an
admin who holds the keys of both.

**Running discounts.** Promotions says what runs, reporting ranks by GMV of the period. A seller order
with two discounts counts in both rows, so the rows do not add up. Used in 1 to 4 orders the figures
are held back; `sales` is the goods with GST as paid, not lowered by refunds, like GMV.

Reads: `(market_id, confirmed_day)`, grouped in the database. A single day range of a busy Market is
the widest cost; revisit with a daily rollup if a 13-month range passes the section's 1.5 s
(FE-20261224-marketing-discount-uses-rollup).

Deploy: migrations first, then API and worker together. Nothing has to be started by hand.

### Coupons (marketing plan PR 1.6, 2026-12-25)

**One discount, one row.** The cost has a fourth kind, `coupon`: what a promotion took when it is used
with a code (`CART_CODE`, `BATCH_CODE`, personal coupons included), whatever it gave, free delivery too.
`promotion` is the rest. Promotions says which of the asked keys need a code
(`codePromotions`); the type of a promotion never changes, so a use never moves between rows. The total
is not touched by the split (tested). If that answer fails, the whole section fails: a cost with the
wrong rows would look right. Coupons taken with points have a row of their own (next heading); those given
for an invite are still in this one (FE-20261225-marketing-cost-coupon-sources).

### Rewards taken with points (marketing plan PR 6.3 D, 2026-12-26)

The kind `points-reward`, "Points rewards" in the panel (the name of the program is a setting, so no text here
has it): what buyers got for their points. Each cent is in
one row and counts at one moment:

- **Coupons and free deliveries** count when an order that used them is paid, like every discount, and leave
  `coupon`. All of them hang on the one promotion a Market keeps for them, so promotions answers its code kind
  as `points` and no use has to be looked at. The section Coupons leaves them out everywhere, also in what ended
  unused and in Now, so its `amount` stays the row Coupons.
- **Store credit** counts on the day it is given, read live from wallet (`pointsCreditCost`: the grants with the
  reason `points-reward`), for the same days and the days before. Paying with it is never a new cost, and credit
  that ends unused stays counted: Mondapac gave it for points that are gone. Nothing takes such a credit back
  today; whoever builds that has to lower this row.
- Both are inside the total and Mondapac's share. A credit is in no count of discounted orders: `uses` of the
  row are coupons used plus credits given. The row is absent while it is empty, so a Market without the points
  program sees no change.
- **Hold-back.** 1 to 4 of them are held back as for every kind. The whole card opens at five discounted orders;
  without any at five orders with a commission reward; without those at five credits.
- If wallet fails, the whole section fails, as with the seller ledger: a total without it would be too low.
- **Months of a level** taken with points have no amount: no money is given or left out, only deliveries and
  points of those months, which are in their own rows.
- The wallet read has no index on the time: 0.16 s for 30 days among 600,000 credits
  (FE-20261226-wallet-points-credit-index).

### Shop referrals (marketing plan PR 3.6, 2026-12-25)

The cost has a last kind, `seller-referral`: commission Mondapac did not take from a shop that brought a
shop or was brought. It is no discount, so no buyer paid less and `orders` does not count it.

- Read live from the seller ledger (commission-payouts' `commissionRewardCost`), under the caller's own
  context, for the same days and the days before. If either read fails, the whole section fails: a total
  without it would be too low and look right.
- Attribution as for discounts: the day the payment was confirmed. Whatever refunds gave back to the
  rewards since is already taken off, whenever it happened, so a past period can get lower. The card does
  not show that part apart, unlike `returned` of the discounts.
- The amount is in the total, in Mondapac's share and in the amount of the period before.
  It is the ledger's commission: GST on the commission is not built yet, so none is added to it.
- `uses` are seller orders with something left of the reward; 1 to 4 are held back as for every kind. As
  for every kind, a single held row can be worked out from the total; the same key opens the seller ledger,
  which has the amount of each order.
- The amounts show from five discounted orders, or, without any discounted order, from five orders with such
  a reward. One to four discounted orders keep the whole card closed.
- When only one to four orders of the period before had a cost, its amount is left out and the change is
  "n/a" (also on the dashboard's highlight).
- The ledger read holds one row per rewarded seller order in memory. Past about 50,000 in a window it has to
  become one SQL sum.
- The row is absent where the Market gives no rewards (the tax key) and the period has none.

**`reporting.view-marketplace-coupons`** (both keys of `discount-cost`, a platform admin acting as
themselves) builds the section `coupons`:

- `uses`, `amount` and the change come from the same function as the cost card
  (`application/cost-totals.ts`), so the card and the row cannot differ, also while the older uses are
  still being read.
- `endedUnused`, `now` and the apology uses come from promotions (`couponFigures`). The amount of the
  apologies is summed from `discount_uses` after refunds (`costOfUses`), so it is a true part of the
  amount above it. Until the older uses are read it is promotions' own amount, as for the cost.
- `off` only when nothing is left to tell: no use, none ended, and no figure of now.

**Hold-back.** Money of 1 to 4 uses is null; the apology amount too when 1 to 4 other uses would be left. An admin can still take one figure from
another; as for the cost, that viewer may see each promotion's spend anyway.

## Abandoned carts (dashboards v2, phase 2, nightly snapshot)

- Table `reporting.daily_abandoned_carts`, one row per (Market, day): `cart_count` and an approximate
  value in the Market's currency. Written by `reporting.snapshot-abandoned-carts` (rule `system`,
  hourly job of the same name) through cart's `CartReportingFacade.abandonedCarts`
  (`cart.count-abandoned-carts`, rule `system`).
- Definition: an ACTIVE cart (guest or signed-in; never a merged one) with at least one line, no
  order mark (a paid order cleared lines from it and the buyer has not changed it since; the same
  "not ordered" as the cart reminder), last changed at or before 24 hours before the end of the
  Market day (absolute hours, the Market's zone, the injected Clock). It is a level, not a flow: the
  read shows the period's latest snapshot day (`asOfDay`) against the latest day of the period
  before, never a sum of days.
- When: once yesterday ended at least 2 h ago in the Market's zone, on the first hourly run, and
  only yesterday. The carts are read as they are at that run, so a cart changed between midnight and
  the run is left out (slightly fewer, never more). An older day is never written late, since a
  cart's past state cannot be read: a day missed while the worker was down stays without a row and
  the card shows the day before it.
- Value: each line's quantity times its price when added or last changed (`price_at_add`), summed.
  Approximate by design (prices change; the card says "about"); it is never the price now and never
  a basis for money decisions. When any line is in another currency than the Market's, the value is
  null (no conversion) and the count is still written; the job logs the currencies only.
- No cap (Mojtaba M1, option A): cart answers with two aggregate statements in one read-only unit,
  scoped by Market and tenant at both levels (Hassan L1): the lines grouped by currency and quantity
  with their prices summed (value = quantity × that sum; a line holds 1 to 999 units, so the groups
  stay few), and a count of the carts that have a line. No row reaches memory and no raw SQL is
  used. The unit opens no transaction (ADR-0025), so a cart changed between the two statements can
  make the count and the value differ by that cart: within "about". If the statements get slow at
  volume: FE-20261125-reporting-abandoned-carts-paging.
- Privacy: counts and a sum only. No cart, account or guest id leaves cart's adapter; nothing is
  logged but the day, a reason code and currencies. The table has no account, customer, guest,
  offer or seller column (db-spec `reporting-abandoned-carts`); SELECT and INSERT only for the
  application role. The read answers `not-enough-data` below 5 carts on the latest day, with no
  count and no value (a value of one or two carts would be one person's cart). The same residual
  risk as the funnel (Hassan L1): two overlapping custom ranges can show two different latest days,
  each over 5; no single small count is ever answered.
- Read: `reporting.view-marketplace-abandoned-carts`, key `ordering.order.view` (no new key),
  platform admin acting as themselves; `GET dashboard/admin/kpis` section `abandonedCarts`.
- "Reminders sent" (in the design mock) is deferred: the cart reminder exists, but
  `notifications.cart_reminders` records a stage when it is taken, before consent and address are
  checked, so counting it would overstate the mails sent
  (FE-20261125-dashboards-abandoned-carts-reminders-sent).

## Where the panel shows the catalogue and customer figures (analytics section, PR 4)

Zero-result searches are on Analytics > Catalogue; the shopping funnel, abandoned carts and the
reviews of the last 30 days are on Analytics > Customers. The reads, keys and minimums are the same;
until the dashboard is slimmed (PR 7) the same cards are there too. `averageChangeTimes100` is a
difference in hundredths of a star: show it in stars, never as a percentage.

## One-figure reads for the analytics highlights (analytics section, PR 1b)

Six reads behind the dashboard's `highlight-` sections (docs/modules/dashboard/notes.md has the table
of names, figures and keys). Each is its own use case under the key of its figure's card, for a
platform admin acting as themselves, in one read-only unit (`application/highlight-flow.ts`); no
new key, table, index or stored figure. The Marketing highlight uses
`reporting.view-marketplace-discount-cost` as it is.

- `view-marketplace-on-time-rate`: two `dailyTotals`; the rate and minimum of the operations card.
- `view-marketplace-active-sellers`: `sellersWithOrders` of the period and of the one before.
- `view-marketplace-viewers-who-paid`: the funnel's days; paid ÷ viewed, held back below 20 viewers,
  and null below 5 who paid, exactly where the funnel hides its last step.
- `view-marketplace-top-category`: `topCategories` with limit 1 and `categorySales` three times (all
  categories now and before, and the SAME category before). The share is of every category's sales,
  not of the card's five. `orders` counts a seller order once per category, as the card does.
- `view-marketplace-delivery-result`: the card's `tallyOf` over two `totals`, the unplaced charges
  and where the backfill stands; no free delivery or cancelled quotes.
- `view-marketplace-paid-orders`: `paidSellerOrders` (the `paid` of `orderStatusTallies` in one count
  instead of its five reads or more) with the instants of each range, so the dashboard counts
  chargebacks over the same Market days.

## Results of a campaign (marketing plan PR 4.4)

`GET reporting/admin/campaigns/:id` answers one campaign from reporting's own rows, for a platform
admin acting as themselves. Two use cases: `view-campaign-results` and `view-campaign-margin`. The
second also needs `reporting.delivery-report.view` and fails alone. No new table, index or key.
reporting imports marketing, never the other way: ordering already imports marketing.

- **Whose order.** An order is the campaign's when its one source is a link or partner code of it, or
  when it took one of its discounts and was paid in `[startsAt, endsAt)`. It counts once. The same
  order can be in the results of two campaigns (the link of one, the discount of another), so results
  of campaigns are never added together.
- **A friend's invite** comes before a link: a linked order that a friend brought and that was the
  buyer's first is not the campaign's, unless it took one of its discounts while the campaign ran
  (then it counts as one with a discount only). While the first-order flag is unknown it stays with
  the link.
- **Which goods.** A sourced order brings all its seller orders; one with only a discount brings those
  the discount was on, as the running discounts do. Sales are goods with tax less refunded goods, so
  they are lower than GMV, which keeps refunds in.
- **Left out.** Cancelled, fully refunded and unpaid orders are counted apart and are in no other
  figure but the cost and net revenue, where they cost money too.
- **Buyers.** `buyerFirstOrder` of the seller orders; an unknown flag is told, never guessed.
- **Cost.** The campaign's own discounts on its orders by payer, less what was given back.
- **Net revenue.** `order_net_revenue` of all paid orders of the campaign, whole orders, behind the
  same gate as Net revenue (history read, ledger matching, 80% counted by orders and by GMV; the paid
  seller orders tell the GMV of an order without a row). The
  histories of credits without an order do not hold it back: those belong to no campaign.
- **Held back.** No amount under 5 orders. In the split by source and by link, a count of 1 to 4 is
  null, and so is the smallest other one when the total would tell it; sales go with their count. Counts
  alone can sometimes still be worked out from many small rows; no amount or buyer can. The
  left-out counts are shown as they are: they carry no amount and name no buyer.
- **Size.** Over 50,000 orders the answer is `too-many-orders`. `seller_orders` has no index by order,
  so it is read by the campaign's paid days (to 14 days after the end) in batches of
  25,000 ids: about one second at the limit, and the whole page about 2.5 seconds.

### Sales by campaign link (marketing plan PR 4.5)

**`reporting.view-marketplace-campaign-link-sales`** (both keys of `discount-cost` and
`marketing.campaign.view`, a platform admin acting as themselves) builds the section
`campaign-link-sales`: the orders **paid** in the period that a link, a partner code or a friend's
invite brought.

- **One order, one row**, so here the rows do add up to the total. Marketing tells the source of each
  order (`orderSourcesForReport`); a friend's invite takes it when a seller order says it was the
  buyer's first. An invite on a later order, without a link or a code, is no source.
- **Not the sum of campaigns.** A campaign's results also hold the orders that only took its discount,
  over its whole time.
- Sales, and what is left out, are as in the results of a campaign. The share is of the period's GMV,
  which keeps refunds and cancelled orders in, so it is a little low rather than high.
- **Rows.** The five links that sold the most, "other links", all partner codes, all friend invites.
  A link of 1 to 4 orders is never named, nor one that must be held back: its name alone would say five
  or more. `shownParts` holds back as in a campaign; under five orders
  in all there are no figures. A source without an order has no row.
- **Placed and paid.** Marketing knows when an order was placed, so it is asked from seven days before
  the period to an hour after it.
- **Size.** Over 20,000 stored sources, later orders of invited buyers among them, the answer is `too-many-orders`; at that number the section
  takes about half a second (measured beside as many other orders), of the 1.5 seconds it has.

### Referrals (marketing plan PR 3.10)

The Referrals card has two halves and so two sections, each with the key of the page it opens. A viewer
without that key gets `null` from the server for that half; one that fails leaves the other alone.

**`reporting.view-marketplace-friend-referrals`** (both keys of `discount-cost` and
`promotions.referral.view`) and **`reporting.view-marketplace-shop-referrals`** (both and
`marketing.seller-referral.view`), a platform admin acting as themselves. The owners count
(`promotions.referralFigures`, `marketing.shopReferralFigures`); no buyer or shop is named.

- **Friends.** Invites: friends who joined in the period. First orders: how many **of those friends** have
  a delivered first order large enough for the reward by now; one held or refused after that is among them.
  The share is of one group and grows later. The day a first order qualified is not stored. The New buyers card counts first orders **paid** in the period: another number.
  Referrals of a trial never count.
- **Friends' rewards.** Store credits given in the period (waiting or granted, both sides) and invite
  coupons used in its paid orders, those after refunds from `discount_uses` (`couponUseTotals`, shared
  with the apologies). The coupons are part of the row Coupons of the marketing cost; the credits are in
  no row of it yet (FE-20261225-marketing-cost-coupon-sources), and the card's hint says both.
- **Shops.** Joined and goal reached, each by its own day; a rejected one does not count as reached, a held
  one does. The goal shown is of the terms in force. Rewards are the row `seller-referral` of the
  marketing cost, by the same read, so the two cannot differ.
- **Hold-back.** Money of 1 to 4 rewards is null (for shops also of 1 to 4 paid orders, as the cost card does),
  the share under five invites too. Counts stay counts. As under Shop referrals above, a viewer of the cost card can work a
  single held row out from its total, and five orders can be of one shop; the same key opens the seller ledger.
- **`off`** when a program is closed and has nothing to tell: nothing in the period, no reward, nothing
  held. A program closed later keeps its past figures. Both are off in Australia now, so there is no card.
- **Held** is as of now, the same rows as the queue on Needs action; null for friends while promotions are off.

### The points program (marketing plan PR 6.9)

**`reporting.view-marketplace-points-program`** (both keys of `discount-cost` and `loyalty.program.view`), a
platform admin acting as themselves. `loyalty.pointsFigures` adds up (docs/modules/loyalty/notes.md, "Figures for
Analytics"); reporting stores nothing, sees no account and only decides what may be shown.

- **Period**: points given and used. **Now**: what is owed, waits and ends soon, and the members by level.
- **Hold-back.** The points of 1 to 4 buyers are null, each sum by its own count; so are the points of rewards
  being made when nobody has usable points, for whose they are is not counted. The money goes with the points
  it is of. Counts of members stay counts. The points that end soon are also null when
  1 to 4 buyers with usable points have none that end: owed less ending would be theirs. Accepted: the same key
  opens the report, which shows the sums of today and of two months whole, and a held-back day is the
  difference of two periods. No buyer is named. When all usable points end soon, owed less ending is the points in rewards
  being made, which the report shows whole too.
- **States.** `not-enough-data` below 5 members. `off` when the program is closed, has no members and moved
  nothing in the period, and in a Market without one; closed later it keeps its figures, with `open` false.
- `withoutLevel` is told only when all levels are of one club: a member of two would count twice.
- An answer in another currency than the Market's is an error, not an amount.

## Sales of every seller, for the seller map (seller map PR 2, 2026-12-25)

- `marketplaceSellerOrders` (key `ordering.order.view`): paid orders by seller in the period, without money, and whether
  the Market has ever had a paid order. `marketplaceSellerSales` (key `commission-payouts.settlement.view`): goods with GST
  before refunds, by seller, the GMV of the Sales page.
- Contract only. One seller's money: a caller answers sums only, under the small-group rule of ADR-0074 decision 7.1.

## Guest sign-ups: accounts and first orders per place and group (guest sign-up PR 1.2)

- `reporting.guest_sign_up_days`: per Market, UTC day the accounts were created, `source` and `arm` (`A`, `B`, or `none` for
  a sign-up outside the test), how many confirmed accounts (`signed_up`) and how many of them paid their first order within
  30 days, the first day included (`ordered`). Totals only, never an id. 13 months.
- Job `reporting.roll-up-guest-sign-ups`, hourly. For each day that is due it asks identity for the accounts page by page,
  asks ordering which of them paid a first order in time (`OrderingReportingFacade.firstOrdersPaidBefore`), writes the
  day once, then has identity delete the rows. A stop between the last two repeats the deletion only. A day an owner
  cannot answer stays for the next hour, and the job fails so that the alert on failed jobs sees it; on the 34th
  day identity deletes it uncounted, never half counted. In normal running the purge finds nothing: the warning
  `identity.sign-up-sources-lost` means that a day may not have been counted.
- A sign-up with `Sec-GPC`, an account erased before its day is counted, and an account not confirmed by then are not in the totals.
- **Rules for the card (PR 3.1), the first reader.** Add the days of the period up first, then hide every group of
  fewer than `MIN_SIGN_UP_GROUP` (5) accounts; hide the complement too when it can be worked out from a shown total. Compare
  groups `A` and `B` only, never places: people at the checkout are a different crowd from people at a popup. No
  automatic winner, and no price, reward or targeting from it. Say that shoppers who ask not to be tracked are not counted.
  The threshold is applied in the use case, with a test, never only on the page: a stored row can be of one account, and
  with the account's sign-up day somebody with database access could link it back (Hassan L1, accepted here).

### The result card (guest sign-up PR 3.1b, 2026-12-26)

`reporting.view-marketplace-guest-sign-ups` is the only reader of the totals (Analytics > Customers, section
`guest-sign-ups` of `GET dashboard/admin/kpis`). Keys `ordering.order.view` and `storefront.popup.read`, both.

- **Two groups, side by side.** Group A (may see the form) and B (never does): guests, accounts of any `source`, and
  those with a first order in 30 days. Rows with the arm `none` are left out, so these are not all sign-ups.
- **Guests** are engagement's `reached` steps: a browser reports it once, when it joins a group
  (`EngagementFacade.signUpGuests`). Without them the groups could be compared only at an even split, and the
  comparison group can be any share from 0 to 50%.
- **Both shares are of guests.** Only guests are put in a group at random. The form changes who makes an account, so a
  share of accounts would not compare like with like. The 10,000 guests are sized for accounts, not for first orders.
- **12 full weeks**, Monday to Sunday in UTC, that end 31 days ago or earlier, whatever period the page shows. Whole
  weeks, so that two answers a day apart cannot be subtracted to find one day. Accepted: two answers a week apart, in the
  first weeks of a form, differ by one week; and a day counted late (up to day 33) can show up alone.
- **One comparison share per window.** Changing the size of the comparison group while a form runs mixes weeks with different
  splits, which can skew the result. Read it again once 12 weeks have the same share.
- **Hiding is in the use case**, after the days are added up: accounts under 5; first orders under 5, or when fewer than 5
  accounts did not order. The two rows have no total, so a hidden one cannot be worked out from the other.
- **No winner.** `enoughGuests` says only that both groups have 10,000 guests, enough to tell 2% from 2.6%.
- No migration: both reads go through the primary keys, over at most 84 days.

## Today so far (dashboard v3 PR 2, 2026-12-26)

`marketplaceTodaySales` and `marketplaceTodayOrders` read `reporting.seller_orders` for one Market day, not the
rollups, because a rollup has no time of day (`domain/today-so-far.ts`, `PrismaTodayReader`).

- **Compared with** the same weekday last week up to the same time on the clock, not 168 hours ago: when the clocks
  changed in between, it is 167 or 169. A time that last week skipped is read an hour later; of a time it had twice, the first counts.
  So in the hour after a skipped one, last week's figure can step back once.
- **Sales** are goods with tax before refunds: the GMV card for `today`. The KPI period `today` keeps its own comparison,
  with the whole of yesterday.
- **Orders** are seller orders paid. **First-time buyers** are distinct orders known to be the buyer's first; an unknown one is
  not counted.
- **No percentage** (`na`) below 5 paid seller orders on either side, nor on a base the KPI cards refuse; `naReason` says which. The values are always given.

## Sellers' tax per sale and refund (tax section PR 2.1, 2026-12-26)

`reporting.seller_tax_facts` (migration `reporting_seller_tax_facts`) has one row per paid seller order (its order
confirmation) and one per succeeded refund of goods (its credit note). It is the data of Analytics > Tax; nothing shows it
yet. PR 2.3 adds the page, its permission and its HTTP reads on `SELLER_TAX_READER`.

- **Everything is frozen.** The rate and tax are the line's, the status is the seller order's `seller_registered`
  (ADR-0073 decision 2). A refund takes the status of the seller order it refunds, whatever the seller is now. No rate,
  category or registration is looked up again.
- **Four parts, tax included.** Goods taxed above 0 (`taxable`); at 0 because of the goods (`tax_free`, GST-free in
  Australia); at 0 because the seller was not registered (`unregistered`); with no saved tax (`unrecorded`). They add up to
  the goods of the document plus the discounts Mondapac paid on them (section of 26 Dec below), and `tax` to its saved tax, or the recorder refuses the fact
  (`domain/seller-tax.ts`). So a sum of facts equals the documents, plus those discounts, to the minor unit
  (`ordering-reporting-reads.db-spec.ts` compares them with the Invoices list).
- **Unknown is never 0.** Status `unknown` is not "not registered"; its goods at 0 count as tax free. `tax_recorded` is
  false when a line has no saved tax: the reader counts those documents (`withoutTax`) and the page must say so. In
  a Market whose prices exclude tax, such a line's amount is short by the tax nobody saved.
- **Delivery is Mondapac's**, never the seller's, so it is not in this table, and a refund of the delivery alone has no row:
  the refunds counted here can be fewer than the credit notes.
  Never add a seller's tax and Mondapac's, whose data is in the next section.
- **The day is the seller's own** (ADR-0073 decision 9): the sale on its paid day, the refund on its own day, in the zone
  the seller had when the fact was first written. The zone stays with the row; a seller who moves keeps the past.
  Without an approved zone it is the Market's, also for good. So these days can differ from the sales report's, which are
  the Market's.
- **A status that changed** in the period gives the seller two rows (`sellerTaxRows`, by seller and status).
- Who bears a refund changes nothing here: every succeeded refund of goods counts.

**Writers.** The one `FactRecorder` writes the tax fact in the same serializable unit as the sale or refund, so the event
worker, the nightly reconcile and the backfill all fill it. The two are written together or not at all: a fact refused
for its tax alone (`reporting.fact-write-failed` names it) is missing from the sales figures too, and every write of a sale or
refund needs `sellers` to answer. The reconcile and the backfill still write
the other facts of the batch. An event is refused whole; the nightly reconcile then writes its good facts and logs the
refused one. Recovery is that of any refused fact, above.

**History.** Two more sales kinds of the backfill, `tax-sales` and `tax-refunds`, walk reporting's own paid seller
orders and refunds by id, 100 a page, and record again those without a tax fact. An older fact gets the zone the seller
has on the day of the backfill, because no earlier one was kept.

**Whoever reads it:** show no figure until all four rows of the Market (`seller-orders`, `refunds`, `tax-sales` and
`tax-refunds`) have `finished_at` and `failed_facts` 0: a document refused in the first two is in no table the tax passes
walk. That does not cover a later event reporting kept refusing, so an alarm on `reporting.fact-write-failed` stays needed. During a rollout an
old worker can record a sale without its tax fact after the pass has walked it; the nightly reconcile (seven days)
fills it. After any rollback of the code, once the new code runs again and no old worker does, delete the Market's `tax-sales`
and `tax-refunds` rows of `backfill_progress` as the migration role: the passes run again and fill only what is missing. Release
order: migration, then API and worker.

## Mondapac's own tax: supplies and costs (tax section PR 2.2, 2026-12-27)

The data of the other card of Analytics > Tax: what Mondapac owes on its commission and its deliveries, less the tax on
what it buys. The page is PR 2.3 (next heading). Migrations
`reporting_own_tax_facts` and `reporting_own_tax_facts_validate`. No tax is worked out here: every figure is one that an
order, a ledger row, a courier invoice or a Stripe fee has on record, and one that is missing is counted, never 0.

| Row | From | Its day (Market zone) | Tax not known when |
| --- | --- | --- | --- |
| Commission, and its refunds | `ledger_entries` | the ledger row's: paid, or refunded | no `commission-tax` row covers it, unless Mondapac was not registered |
| Delivery | `seller_orders` | paid | `shipping_tax_recorded` is false |
| Delivery refunds | `refunds` | refunded | the order's delivery tax is not known |
| Courier invoices | `courier_invoices` | the day on the invoice | `billed_tax_amount` is null |
| Card and dispute fees | `fee_charges` | charged | `tax_amount` is null |

- **0 or unknown.** `seller_orders.shipping_tax_recorded` tells a delivery taxed at 0 (true) from one whose tax nobody saved
  (false, and `shipping_tax_amount` is then 0). A delivery that cost nothing is true.
- **Mondapac's registration** is `seller_orders.platform_status`, frozen on the order (ADR-0073 decision 6.4). `unknown` is not
  "not registered". A refund takes the status of its seller order. A delivery keeps its saved tax in every status, so one
  without it is always missing; a commission of an order placed while not registered rightly has none
  (`domain/own-tax.ts`).
- **Commission tax** is a ledger row beside the commission, whose base is that commission (tax PR 3.4 writes them; an
  order placed before that, or while the adviser's topic was closed, has none and counts as missing it for good). It is on record when the bases cover the
  commission of the seller order in the period; both rows are posted at one moment, so on one day.
- **Fees count on the day they were charged**, not on the order's as in Net revenue, and in the currency of the Stripe
  balance. So these rows do not add up to Net revenue. Stripe's fees outside orders are not recorded anywhere.
  Payments' ids are the key: whoever empties `payments.fee_charges` to read Stripe again empties `reporting.fee_charges` too,
  or every fee counts twice.
- **A courier invoice counts whole**, disputed charges too, as the paper states it; a credit note is below zero and a voided
  one is 0. A tax an admin enters after Confirm sends no event: the nightly reconcile brings it in.
- `supplies` joins reporting's own tables in the named statement `reporting.own-tax-supplies`, so it needs a read-write unit
  though it only reads. `costs` takes the days on which Mondapac was registered; a cost on another day is not claimed.

**Writers.** The sales writer fills the two columns with the fact, the invoice writer the invoice's; the net revenue writer
copies the fees of an order (insert-only, a fee that says something else is refused) before it locks the order's row.

**History.** `own-tax-sales` (sales backfill) records again the paid seller orders without a `platform_status`;
`fee-charges` (net revenue backfill, after `net-revenue`) reads every paid order once more; `invoice-tax` (in the delivery
cost backfill job) records every confirmed invoice again.

**For PR 2.3:** show no figure until every row of `OWN_TAX_BACKFILL_KINDS` has `finished_at` and `failed_facts` 0, and say how
many documents have no tax on record and how many orders have unknown fees (`ordersWithUnknownFees`: every order paid up to
the end of the period (look at its EXPLAIN on a large Market first), because a dispute brings a fee months later, on a day nobody knows until it is read). Before release: the
migrations, then the API and the workers, and no old worker may run on: it can leave an old answer in `fees_complete`.
After any rollback of the code, once the new code runs again and no old worker does, delete the
Market's three rows above from `backfill_progress` as the migration role.

## Analytics > Tax (tax section PR 2.3, 2026-12-27)

Two reports on the same Market days, owed by different parties and never added together: Mondapac's own GST
(`domain/own-tax-report.ts`) and the sellers' (`domain/seller-tax-list.ts`). Estimates from the records of the platform.

| Route | Key | Answer |
| --- | --- | --- |
| `GET reporting/admin/tax-report` | `reporting.tax-report.view` | Mondapac's card and the sellers' totals |
| `GET .../export` | that and `reporting.tax-report.export` | the rows of Mondapac's card, CSV or XLSX |
| `POST .../sellers/list` | that and `reporting.tax-report-sellers.view` | the sellers one by one: a super list; a searched name is only in the body |
| `POST .../sellers/export` | all three | the same rows as a file |

The keys are protected, so only the Platform Administrator holds them. `highlight-tax` of the dashboard asks
`marketplaceOwnTax` with the first key; its tile opens the page on the very days of the figure.

- **Periods** (`domain/tax-period.ts`): this or last month or quarter, or a custom range. Without one the API takes the
  Report period of the Tax settings and says which it took. Quarters start from the rule `tax-year` in force.
- **When a figure shows.** Unknown status: none. Every backfill pass must be finished with no failed fact, each card by its
  own passes: else `running` or `failed`. A row waits while its adviser topic is not confirmed (`ROW_TOPIC`, and
  `own-registration` and `accounting-method` for all): it has no amount and is not in the totals, which are then `incomplete`.
- **An unknown side is never 0.** `collected` or `paid` is null when no row of it has a tax. `toPay` is null while a side is, and while it
  would be a refund with a row still unknown or a sale without its tax. The page, the file and the highlight then show no amount.
- **What counts while registered.** A supply by the status frozen on its order, and without one by the day; a cost by the
  day only. A refund of an order from before the registration takes no tax off.
- **Delivery tax charged while not registered** (ADR-0073: the rate stays) is `deliveryTaxWhileNotRegistered`: in no total,
  with that of a sale without a status outside the registered days,
  and it makes the figures incomplete. Whether it is owed is a question for the adviser.
- **While not registered** the card shows the income of the last 12 months, whatever the period, beside the limit of the
  rule `seller-registration-warning`, which is Mondapac's limit too. Refunds are said beside it, and are taken off
  only when the rule's `refunds` says `subtracted` (`refundsTakenOff`).
  A tax charged while not registered is part of the income. The card adds `figures` when the period holds supplies of
  registered orders (refunds after the registration ended) or a charged delivery tax.
- **A seller has one row per status** (`id` is `seller:status`), in its own zone's days. `known` says what the tax is worth:
  `unknown` and `not-registered` have no amount in the panel or the file, never 0.
- **The other modules are asked before the unit opens**, as units do not nest. The unit is read-write only because a named
  statement needs that; nothing is written but the audit entry of an export. The page and the file wait 20 s for it, the
  highlight the default 5 s, and it stops between two statements when the dashboard no longer waits (`signal`). The days of a
  registration are read apart only when a sale has no status.
- **Searching or sorting the sellers by name** needs every name (`everyStoreName`: the approved ones, and
  the name on the file of a store not approved yet). When `sellers` does not answer either, the list is
  `access.unavailable`: with a part of the names it would hide stores.
- **`ordersWithUnknownFees` reads the Market's whole `order_net_revenue`**: 0.16 s with a million orders (synthetic, 500
  unknown). Past some millions it needs a partial index on `(market_id, paid_day)` whose predicate is written as the query
  writes it, `fees_complete = false OR fees_complete IS NULL`: `IS NOT TRUE` is not matched.
- **Exports** are audited with the period, the format and the number of rows, no name. `tax-report.not-ready` (409) when
  there is no figure; more than the Market's row limit is a 413.
- **Release:** API and workers before the admin panel (an older API refuses `highlight-tax`).

### Which costs are claimed back, and the figures beside Net revenue (tax section PR 3.6, 2026-12-30)

- **The rule `own-tax-costs`** (ADR-0076) says whether the tax in courier invoices and in card and dispute fees is `claimed` or
  `not-claimed`. The tax adviser's answer is `claimed` for both (AU). `OwnTaxSources.costClaims` reads the whole past of the rule, and
  `ownCostDays` cuts the registered days by the choice that held, so **a cost keeps the choice of its own Market day**. A
  change counts from the whole day it starts on. Days with the same choice are one read of `costs`, so there are as many
  statements as different choices, usually one.
- A cost that is not claimed is in `net` in full and in `tax` as 0; `notClaimed` counts them. Nothing of it can be missing, so a fee
  without a tax on record, in another currency, or not known yet does not make the figures incomplete.
- Paid orders with unknown fees are counted up to the last day on which fees are claimed: later ones
  lack no tax, but the amount of the fees row does not hold their cost. A cost that is not claimed and was taken
  in another currency is in no amount: `notClaimedInOtherCurrencies` counts it.
- **A row without documents is not a 0 for its side** while another part of that side is unknown (the other row, fees in
  another currency, orders with unknown fees): the side is null. A row with only costs that are not claimed counts the same.
- A Market without the rule: the tax in its costs is unknown, never claimed. A rule that cannot be read: no report.
- The topic `costs` of the adviser still opens the rows: until it is confirmed they wait, whatever the rule says.
- **Analytics > Finance** shows the same figures under the net revenue breakdown, for a viewer who holds
  `reporting.tax-report.view` too. It asks the KPI section `highlight-tax`, so the tile, the block and the Tax page
  cannot disagree. It is never a part of net revenue: the commission there is without tax, the delivery result and the fees
  include it, and the two count on other days. It also stands while net revenue is withheld.
- **Only one method is built, so these are no rules** (ADR-0076 1.5): accruals (a sale counts on the day it is paid), a refund counts
  on its own day, and the adviser's topic of each row.
- Net revenue without the tax in its parts is not built: FE-20261230-net-revenue-without-gst.
- **Release:** as above, and no change of the rule before every API and worker node runs this version.

## The warning near the registration limit (tax section PR 4.2, 2026-12-27)

A seller who is not registered for tax sees a notice on its dashboard when its sales come near the limit from which a
business must register. `GET reporting/seller/registration-warning`, `ViewSellerRegistrationWarning`, key
`ordering.seller-order.view`, the session's own seller only. It is information, never tax advice, and closes nothing.

- **What is compared.** Both the last 12 months (today included, in the seller's own zone) and the next 12 at the pace of
  the last days, as the tax adviser said. `reached`: the last 12 months are at the limit; `near`: at the share that warns;
  `expected`: only the projection is at that share.
- **Every number and choice is the law and tax rule** `seller-registration-warning` (ADR-0076): the limit, the share, refunds
  and the days of the projection. No rule in a Market is no warning. Starting values: AU $75,000, 80%, refunds not taken
  off, 90 days.
- **Not answered by the adviser, so the cautious choice:** refunds, and orders cancelled after payment, are not taken off (a seller is warned earlier), and the
  projection is a plain pace of the last 90 days. For a seller who started later it is its own days, 30 at least, so one good
  first day is no year.
- **Sales** are the four parts of `seller_tax_facts` less the saved tax, for a sale made while registered only. For another
  status nothing is taken off: an unregistered seller has no tax in its price. Goods taxed at 0 count. Sales in another
  currency than the Market's, sales elsewhere and Mondapac's delivery do not.
- **Who is warned.** Everybody except a seller `sellers` knows as registered now; "unknown" is warned too. It is the one reader
  of `SELLER_TAX_REGISTRATION` outside `tax` (ADR-0073, addendum of 27 Dec): the adapter and its provider file, nothing else.
- **Nothing is stored and there is no admin list**: no alert row, event, list or notice, because a seller's turnover is personal
  for a sole trader. The log has the outcome code only, not even whether there was a warning. An
  admin signed in as the seller sees what the seller sees. Whoever sees the store's sales figures sees the notice (same key).
- **No warning says nothing.** It does not wait for the history backfill: a missing sale only makes a warning later. When
  the rule, the registration or the sales cannot be read, the answer is `access.unavailable`, and the page shows nothing.
- **Index** `seller_tax_facts (market_id, seller_id, seller_day)`: one seller's year, on each opening of the dashboard.
- Later: FE-20261227-seller-registration-warning-by-email (an email).
- Release: both migrations, every API and worker node, then **at once** the panels: the old admin panel's Tax settings page fails
  without the two settings this removed. Look first for a saved `tax-seller-threshold` other than the starting one.

## The seller sign-up funnel (seller sign-up PR 4.2, 2026-12-26)

Analytics > Sellers shows, for the sellers who asked for a code in the period, how many reached each stage until now and
the median time from the stage before: started, email proven, business, store, address, sent, approved, first product, first sale.

- **What counts as reached.** A stage counts the sign-ups that reached it **and every stage before it**, at the latest of
  those times. The setup steps can end in any order, so counts never grow along the list and no time is negative
  (`domain/seller-sign-ups.ts`).
- **Counts only.** The answer holds nine counts, their shares and medians; no seller, id or address. Below five sign-ups in
  the base a share or a median is null. Keys: `sellers.seller.view` and `identity.seller-access.view`, both.
- **Not counted:** invited sellers, the old password sign-up, sign-ups from before the release, and an address that already had
  a seller account. Who stops and comes back once the request has expired (about an hour) is a second sign-up; so, very rarely, are two first requests of one address at the same moment.
- **An address with an account is counted until its code is entered.** Only then is it left out: before that nothing here
  may tell it apart. So "started" can hold a few people who already sell and never entered the code.
- **Where the times come from.** Identity keeps the sign-up itself (35 days), sellers the steps, the sending and the approval,
  catalog the first Offer on sale, and reporting's own `seller_orders` the first sale. `reporting.sync-seller-sign-ups` copies them
  every hour into `reporting.seller_sign_ups`. It asks only for sellers without a sale yet, 100 at a time.
- **A time never moves once kept**, so a file sent again, a new approval or a refund changes nothing, and the figures survive the
  purge of the seller's file. The seller id stays in the row for its 14 months; it names nobody once the file is gone and
  identity has erased the seller's access, which the purge of abandoned applications (PR 0.6b) does.
- **A part that fails** is logged as `reporting.seller-sign-ups.part-failed` with its reason, the rest goes on, and the job then
  fails so the alarm sees it. The next run catches up; a stop of more than 35 days loses the sign-ups in between.
- **Release order:** migration, then all API nodes and the worker, then the admin panel. An older API answers an unknown section with
  a 400, so the panel must be last.

## Discounts Mondapac pays, and the seller's tax (26 Dec 2026)

The seller's taxable amount keeps the discount that Mondapac pays (ADR-0073, addendum of 2026-12-26), under the rule frozen on the
order; with the rule `reduces` the facts hold what the buyer paid. For $33.00 with $8.00 paid by
Mondapac:

- **`seller_tax_facts`** counts $33.00 as taxable with $3.00 of tax: the four parts hold what the buyer paid **plus** Mondapac's part of the
  discount, on sales and on refunds. So they equal the documents' goods plus those discounts, no longer the documents alone.
- **GMV without GST** is the goods paid less their tax, so $22.00, not $22.73. It is the base of the take rate, which is
  a little higher for such orders. GMV with GST ($25.00), commission and every part of Net revenue do not change.
- **`salesExclTax` of the seller KPIs** follows GMV: $22.00, while the seller's own sale without GST is $30.00. No seller screen shows it
  today; define it on the seller's sale before one does.
- No migration and no backfill: no paid order had such a discount before. **Release condition:** an answer is recorded on the topic `platform-discounts` only after
  every API node and worker runs this version. An older worker would store the sale without Mondapac's part.

## Month end package (accounting 3.2, 2026-12-30)

One zip per ended month for the accountant: README, one XLSX workbook and the same tables as CSV. Plain files; a month is never locked.

- **Files.** `domain/month-end*.ts` (which months, the figures, what ties, what may happen to a request),
  `application/month-end-build.ts` and `month-end-files.ts` (the tables), one use case per file beside it, `presentation/jobs/month-ends.job.ts` (build every minute, purge every 6 hours).
- **Sources.** Facts of `reporting` for sales, refunds, commission, fees and courier invoices; `commission-payouts`
  (`month-end.contract.ts`) and `wallet` through their facades. No table of another module is read. An unknown amount is null, in the files "not known", never 0.
- **When.** Asked for by an admin, or by itself from the fourth day after the month (the last three ended months,
  three tries each; a storage or a history that is not ready does not count as one). A package an admin asked for before that day does not replace it.
  Months go back 84. One request of a month waits at a time (partial unique index).
- **It must tie, or there is no package** (`not-tied`): the balance of each seller at the start plus the month is the balance at the end, read
  a second time and on its own. The same holds for the store credit of buyers.
- **Seller balance** = the signed ledger, less what was paid, less what is on its way. `payout_postings.receivable_minor` is not used: refunds and
  disputes are not posted there. A transfer Stripe reverses after it was paid shows as "Open difference in the money checks". It is **not** the
  Overview's "Owed to sellers", which is what can be paid now.
- **Versions.** A digest of the figures and of the rows decides: the same means `unchanged` and no new version, if the older file is still
  there and undamaged. The money checks are in the digest; store names and the time are not. After an answer an admin waits 5 minutes for the same month. The changes against the version before are worked out from the stored `figures`.
- **The file** is in the private object storage; the row holds its key, size and SHA-256. Both are checked at every download, which is audited
  before the first byte goes out.
- **Retention:** law rule `accounting-packages`, 7 years (the tax adviser's answer 12), 5 to 20. **From which date is still open**: we count from
  the day the version was made, the latest of the possible days, so nothing goes too early. The purge deletes the file and keeps the row and its figures; a legal hold stops it, and
  the clean-up of files no row names. **Before the database is restored to an earlier point, stop `reporting.purge-month-ends`** or put the rule on hold:
  versions made after that point have a file and no row any more.
- **Size:** 50,000 rows in all tables together, because the workbook is made in memory; more ends as `too-large`.
- **Keys:** `reporting.month-end.view`, `.create`, `.download`. Only Platform Administrator holds them; give them to the accounting people.
- **Release order:** migrations `20261225194000` and `20261225194010`, every API node and worker, then the panel. **Going back:** the
  `down.sql` files refuse once a package was made or the rule was changed. The code can go back without them.
- **Later:** FE-20261230-month-end-accounting-program-export, FE-20261230-month-end-order-rows, FE-20261230-month-end-detect-changed-month,
  FE-20261230-month-end-reads-at-scale.
