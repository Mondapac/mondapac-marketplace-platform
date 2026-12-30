# reporting: physical data design (dashboards upgrade, phase 3)

Owner: `reporting`. Schema `reporting`. Migration `20261122200000_reporting_daily_rollups`. Module
notes: `docs/modules/reporting/notes.md`.

## Tables and expected size

| Table | Key | Rows | Growth (per year at 100k paid seller orders) |
|---|---|---|---|
| `seller_orders` | `(market_id, seller_order_id)` | one per seller order reporting heard of | about 100k |
| `refunds` | `(market_id, refund_id)` | one per succeeded refund | about 3k (refund rate 2 to 3 %) |
| `sales_entries` | `(market_id, kind, source_id, category_id)` | one per seller order and category, plus one per refund and category | about 150k (1.5 categories per seller order) |
| `daily_seller_sales` | `(market_id, market_day, seller_id, currency)` | one per active seller per day | about 365 × active sellers (100 sellers: 36.5k) |
| `daily_category_sales` | `(market_id, market_day, seller_id, category_id, currency)` | one per seller, category and day with sales | about 2 × `daily_seller_sales` |
| `inbox` | `(event_id, handler)` | one per consumed event and handler | about 6 per seller order (600k) |
| `ledger_entries` | `(market_id, entry_id)` | one per commission, refund-commission, seller-cashback and commission tax ledger row (PR 4 of dashboards v2; the tax kinds since tax section PR 3.3) | about 160k (1.5 lines per seller order, plus refunds and cashback); about 310k once Mondapac is registered for GST: each commission row then has a tax row |
| `daily_ledger` | `(market_id, market_day, seller_id, currency, kind)` | one per active seller, day and ledger kind | about 1.2 × `daily_seller_sales` (commission every day, the other kinds rarely); about 2.2 × once the commission has a tax |
| `daily_engagement` | `(market_id, market_day)` | one per Market day (dashboards v2, phase 2: the shopping funnel) | 365 per Market |
| `search_snapshot_days` | `(market_id, market_day)` | one per Market day whose zero-result searches were written (dashboards v2, phase 2) | 365 per Market |
| `daily_zero_result_searches` | `(market_id, market_day, query_text)` | one per Market day and text the search found nothing for and at least ten customers searched | a few per day at launch; at most 2,000 per day by construction |
| `daily_abandoned_carts` | `(market_id, market_day)` | one per Market day (dashboards v2, phase 2: abandoned carts) | 365 per Market |
| `delivery_costs` | `(market_id, seller_order_id)` | one per paid courier seller order (delivery cost report, PR 1.3) | about 100k less the pickups |
| `order_net_revenue` | `(market_id, order_id)` | one per paid order (net revenue, PR 2.1) | about 80k (1.2 seller orders per order) |
| `platform_credits` | `(market_id, source, credit_id)` | one per referral reward the platform funds and credit an admin gave or a buyer took with points (net revenue, PR 2.1) | a few thousand, plus one per store credit taken with points once loyalty is on |
| `fee_charges` | `(market_id, fee_charge_id)` | one per fee Stripe took for an order's payment or dispute (tax section, PR 2.2) | about one per order |
| `seller_tax_facts` | `(market_id, kind, source_id)` | one per paid seller order and one per succeeded refund of goods (tax section, PR 2.1) | about 103k |
| `seller_sign_ups` | `(market_id, sign_up_id)` | one per seller sign-up with an emailed code (seller sign-up, PR 4.2) | a few thousand; at most about 10⁶ under a flood at the hourly code cap; deleted after 14 months |
| `discount_uses` | `(market_id, discount_key, part_id)` | one per discount and seller order it fell on (marketing plan PR 0.8) | about 50k (half of the seller orders with one discount) |
| `seller_monthly_goals` | `(market_id, seller_id, month)` | one per seller and month a goal was set for (dashboards v2 phase 2) | at most 12 × sellers who set goals (100 sellers: 1.2k) |

`seller_orders` also holds `delivery_method` and `delivery_state` (a region code of at most 3
characters, never a postcode; migration `20261124010000_reporting_seller_orders_delivery`): nullable
attributes added without a default (catalog-only change, CHECKs added NOT VALID then validated in the
same transaction, so the ADD COLUMN's exclusive lock is held through the quick validation of all-null
rows), not
rollup keys, with no index until a read needs one (the orders-by-state card of phase 2 reads a range
of paid days already served by `(market_id, paid_day, seller_id)`).

`seller_orders` also holds `buyer_first_order` and `buyer_first_with_seller` (migration
`20261124020100_reporting_seller_orders_buyer_first`, dashboards v2 phase 2): the two flags ordering
freezes at payment, nullable without a default (catalog-only change, CHECK added NOT VALID then
validated in the same transaction, which holds the ADD COLUMN's exclusive lock through the quick scan
of all-null rows: no lock is avoided, none is needed): both or neither, only with `paid_at`, a first order is the first with its seller), not
rollup keys and with no index until the new-and-returning card reads them. No customer or account id
is stored anywhere in reporting.

`discount_uses` (migration `20261225141300_reporting_discount_uses`, marketing plan PR 0.8): what each
discount took off each seller order, who paid for it and what was given back. The rules are in the
module notes; the CHECKs hold what must always be true:
- `part_id` is the seller order, or the order when the seller orders are not known; then `seller_order_id`,
  `seller_id` and `sales_amount` are all null, so unknown sales can never be read as 0.
- `amount = seller_share + platform_share`; what was given back is at most its share, and is 0 for a
  cancelled order (`released` gives all of it back) and for a delivery discount.
- `discount_key` fits its `kind`: a promotion id, `first-order`, or `free-shipping:<zone>`.
- `order_mark` and `use_mark` are 1 on one row of the order and of the use, so a sum counts each once.
- Indexes: `(market_id, confirmed_day)` for every read of the cards, `(market_id, order_id)` for the
  writer. The key-led index is the primary key.
- Application role: SELECT, INSERT, and UPDATE of `released`, the two returned shares and `read_at` only.
- Derived data: its backfill rebuilds it from promotions and ordering. No customer, no code.

`delivery_costs` (migration `20261225060500_reporting_delivery_costs`, delivery cost report): what a
courier delivery brought in and what it cost. The rule and the meaning of `cost_status` are in the
module notes; the CHECKs hold what must always be true:
- `buyer_paid = price - discount - refunded`; for a `confirmed` cost or an `estimate`,
  `cost = courier_price + fees + invoice_other` and
  `result = buyer_paid - cost - credited_by_mistake`; for any other status the figures are null, so an
  unknown cost can never be read as 0. An `estimate` has `courier_price = courier_estimate`. The report may therefore sum the columns.
- The quote (`quoted_fleet`, `quote_amount`, `margin_amount`) is whole or absent, and absent exactly
  for `not-recorded`. A discount reason only with a discount.
- Fleets are checked by form only: the list of fleets is shipping's.
- `read_at` is when the read behind the row began; the UPDATE carries `read_at <= new read_at`.
- Application role: SELECT, INSERT and column UPDATE on the measures; ids, currency, payment and
  method are written once, nothing is deleted.
- Read by the report (PR 1.4) and the Deliveries list (PR 2.3), both within one Market and one
  currency. The list pages by `(market_id, paid_day)` or `(market_id, result_amount, seller_order_id)`;
  its other sorts and the tab counts read the Market's rows (20 to 35 ms at 200,000 rows). Past a
  million rows in one Market, count from an index or cache the counts.
- One row is about 300 bytes; a few hundred MB at 1 million deliveries, indexes included. It is
  written about six times while the order is open, then rarely; no HOT updates for `result_amount`
  (indexed), which is fine at this rate.

`courier_invoices` (migration `20261225090000_reporting_confirmed_courier_costs`, delivery cost
report, PR 3.3): one row per courier invoice that was ever confirmed, with its charges in dispute for
no known delivery (`unplaced_*`, on `issued_on`) and the cursor of the job that reads its deliveries
again (`sync_*`; `sync_finished_at` null = still to do). No invoice number, reference or line. A few
rows a week per fleet, so the job's look for unfinished ones needs no index of its own. Application
role: SELECT, INSERT and column UPDATE on the figures and the cursor. The same migration adds
`courier_estimate_amount`, `invoice_other_amount`, `disputed_charges` and `disputed_amount` to
`delivery_costs` and fills the first from `courier_price_amount`.

`order_net_revenue` (migration `20261225130000_reporting_order_net_revenue`, net revenue PR 2.1): what
is left for the platform of one paid order. The rule and the states are in the module notes; the
CHECKs hold what must always be true:
- `status = 'counted'` exactly when all six states are `known`, and then `net = commission + delivery
  result - discounts - cashback - refunds - fees - lost disputes`; else `net_amount` is null.
- A part has an amount exactly when its state is `known`, so an unknown can never be read as 0. A
  part whose owner was never read waits.
- No amount but the delivery result (and so the net) is below zero, with one exception:
  `platform_discount_amount >= -1000`. A partial refund is rounded down for the buyer and to the
  nearest for the seller, so an order can stand a cent below zero until the line is refunded whole.
  The domain holds the exact limit (one minor unit per refund of a line); the CHECK only stops
  nonsense.
- `goods_read_at`, `cashback_read_at`, `fee_read_at` and `dispute_read_at` are when each owner's
  read began; the writer keeps the newer read of each under the row's lock.
- `seller_order_ids` is the order's own list, for one lookup of `ledger_entries` by seller order; it
  is no reference a query joins on.
- Application role: SELECT, INSERT and column UPDATE on everything but ids, currency, payment and
  `recorded_at`; nothing is deleted.
- One row is about 350 bytes. It is written about ten times while the order is open, then rarely;
  `status` is indexed, so few of these are HOT updates, which is fine at this rate.

`fee_charges` (migration `reporting_own_tax_facts`, tax section PR 2.2): the kind, the amount with its tax, the tax
Stripe stated (null: none stated) in the currency of the balance, and the day it was charged. Insert-only. CHECKs: amount above
0, tax from 0 to the amount. The same migration adds `shipping_tax_recorded` and `platform_status` to `seller_orders` (both or
neither; "not recorded" only for a delivery that cost something and has a tax of 0) and `billed_amount` and `billed_tax_amount`
to `courier_invoices` (no tax without an amount). All four are null only on a row not read again since; no index: they are
summed over the day ranges the tables already have indexes for.

`platform_credits` (same migration): a referral reward the platform funds, a credit an admin gave, or
one a buyer took with points (source `wallet-points`, migration `reporting_points_credits`), on the day given.
Key `(market, source, credit id)`: an id is unique within its source only. CHECKs:
the kinds of each source, and `0 <= taken_back_amount <= amount`. Only `amount`,
`taken_back_amount` and `read_at` have an UPDATE grant.

The same migration adds the kinds `net-revenue`, `referral-credits` and `admin-credits` to the CHECK
of `backfill_progress`, for the backfills of PR 2.2. `points-credits` came
with `reporting_points_credits`.

`daily_engagement` (migration `20261125020000_reporting_daily_engagement`, dashboards v2 phase 2):
four counts per Market day (`viewed_count`, `carted_count`, `checkout_count`, `paid_count`) of
distinct signed-in customers with personalization on, each within the step before (CHECK:
`viewed >= carted >= checkout >= paid >= 0`), and `recorded_at`. Written once by the hourly
snapshot job, at least 2 h after the Market day ends (`createMany` with skip-duplicates on the primary key), and never changed: the application
role has SELECT and INSERT only, no UPDATE or DELETE, so a customer's opt-out or erasure never needs
to touch it. No account, guest, offer or seller column.

`search_snapshot_days` and `daily_zero_result_searches` (migration
`20261125090100_reporting_zero_result_searches`, dashboards v2 phase 2): per Market day, the day row
(`query_count`, `recorded_at`) and one row per folded text (`query_text`, 2 to 50 characters) the
storefront search found nothing for that day (search's own note, `search.zero_result_queries`) and
that at least ten distinct signed-in customers with personalization on searched that day
(engagement's count): `searcher_count` (CHECK `>= 10`) and `search_count` (CHECK `>= searcher_count`).
A text below ten is never written. The day row and its query rows are inserted in one unit by the
hourly snapshot (the day row first, skip-duplicates, so a second run writes nothing) and never
changed: SELECT and INSERT only. No account, guest or session column; the column names avoid
`account`, `customer`, `buyer` and `shopper` (the reporting-facts db-spec scans for them). No foreign
key between the two tables (Prisma models them apart; the unit writes both).

`daily_abandoned_carts` (migration `20261125080000_reporting_daily_abandoned_carts`, dashboards v2
phase 2): per Market day `cart_count` (active carts, guest or signed-in, with at least one line, no
order mark, last changed at least 24 h before the day's end) and their approximate value
`approx_value_amount` (bigint minor units) and `approx_value_currency` (the Market's currency; both
null when a line was in another currency; CHECK: both or neither, amount >= 0, `cart_count >= 0`),
and `recorded_at`. Written once by the hourly snapshot job on the next Market day, at least 2 h
after the day ends, from the carts as they are then (`createMany` with skip-duplicates on the
primary key); only yesterday is ever written, so a day missed while the worker was down has no row.
The application role has SELECT and INSERT only. No cart, account, guest, offer or seller column.

`seller_monthly_goals` (migration `20261125030000_reporting_seller_monthly_goals`, dashboards v2
phase 2) is the one table of reporting that is NOT derived data: a seller's own sales goal for a
calendar month of the Market's zone, set through `reporting.set-seller-monthly-goal`. `month` is the
first day of the month (CHECK: day 1); `amount` is minor units above zero and below 10^15, with its
`currency` (the Market's); `version` starts at 1 and every change raises it (the use case refuses a
stale version; the store's first insert is `ON CONFLICT DO NOTHING`, so a race never aborts the
unit). The application role has SELECT, INSERT and column UPDATE on `currency`, `amount`,
`version` and `updated_at`: the key never changes and nothing is deleted. It stores no account
id (reporting's rule, checked by `reporting-facts.db-spec.ts`): who set a goal is in the audit row.
No index beyond the primary key (one point read per seller and month). Its down migration loses
the goals (no backfill brings them back).

- A goal stored in another currency than the Market's (after a Market currency change) is ignored
  by the read: the seller sees no goal until they set one again (L3).
- The forecast reads the rollups, which lag the events by up to the worker's delay, while the time
  elapsed is exact: early in a day it reads slightly low (L4).
- Growth: about one row per seller per month a goal is set; past months are never deleted (L5).

`guest_sign_up_days` (migration `20261225186750_guest_sign_up_measurement`, guest sign-up PR 1.2): primary
key `(market_id, created_day, source, arm)`, `signed_up` (above zero), `ordered` (0 to `signed_up`), `recorded_at`. At most
15 rows a day. Written once per day by the roll-up; the application role has SELECT, INSERT and DELETE, no UPDATE.
Read by ranges of the primary key.

`seller_sign_ups` (migration `seller_sign_up_funnel`, seller sign-up PR 4.2): when a sign-up started and first reached each
stage; null = not yet. Unique `(market_id, seller_id)`; index `(market_id, started_at, sign_up_id)` for a period and the purge.
No CHECK on the order of the times: steps end in any order. The application role has SELECT, INSERT, DELETE and column UPDATE on
everything but the keys and `started_at`.

`seller_tax_facts` (migration `reporting_seller_tax_facts`, tax section PR 2.1): the seller's goods of one document in four
parts (taxed, tax free, seller not registered, tax not saved) with their tax and the seller's status frozen on the order. No delivery: that is Mondapac's,
in `seller_orders` and `refunds`. CHECKs: a sale's `source_id` is its seller order; no amount is negative; tax only on goods
that were taxed or whose tax is unknown, and never above them; `unregistered_amount` only for a `not-registered` seller, who then
has no `tax_free_amount`; goods without a saved tax are never `tax_recorded`. That the parts add up to the
fact's goods plus the discounts Mondapac paid on them is checked by the recorder, not here: the goods are in `seller_orders` and `refunds`. The application role has SELECT,
INSERT and column UPDATE on the measures; the keys, the currency and `seller_zone` are written once, nothing is deleted.

All rows are small (under 200 bytes), so even 10x this volume stays under a few GB with indexes.

## Access paths

- Rebuild one seller day: the primary key prefix `(market_id, market_day, seller_id)` on both
  rollups and on `sales_entries` (index `market_id, market_day, seller_id`); the four day indexes of
  `seller_orders` combine (BitmapOr) for its OR.
- Admin KPIs over a range: primary key range on `(market_id, market_day)`.
- Seller KPIs over a range: `(market_id, seller_id, market_day)` on both rollups.
- Top categories of a range: `(market_id, market_day, category_id)`.
- Delivery costs: a report over a range reads `(market_id, paid_day)`, one store's
  `(market_id, seller_id, paid_day)`; the biggest losses and the list by result use the partial
  `(market_id, result_amount, seller_order_id) WHERE result_amount IS NOT NULL`; an order's
  cancellation `(market_id, order_id)`; the reconcile's open rows the partial
  `(market_id, seller_order_id) WHERE cost_status IN ('unknown', 'waiting')`.
- Net revenue of a range, in full: `order_net_revenue (market_id, paid_day, status)`; the credits
  given in it: `platform_credits (market_id, given_day)`. A writer's lock: the primary key. The
  orders a later read can still settle (the nightly check of PR 2.2): the partial
  `(market_id, order_id) WHERE status IN ('waiting', 'disputed', 'unknown')`.
- Mondapac's own tax of a period: `reporting.own-tax-supplies` reads `ledger_entries (market_id, market_day)`,
  `seller_orders (market_id, paid_day)` and `refunds (market_id, refund_day)`, joined to `seller_orders` by its primary key;
  costs by `courier_invoices (market_id, issued_on)` and `fee_charges (market_id, charged_day)`.
- Sellers' tax of a period: `seller_tax_facts (market_id, seller_day, seller_id)`, grouped by seller, status and kind. A period is
  read from the facts, not a rollup: a quarter is about 26k rows a Market. The backfill's two passes read `seller_orders` and `refunds`
  by primary key and look the page's ids up by this table's.
- The month-end forecast: the admin month to date and the month before are two `dailyTotals` ranges
  (primary key range); the seller's are two `daily` ranges on `(market_id, seller_id, market_day)`
  plus one primary-key read of `seller_monthly_goals`.
- Net revenue of a range: primary key range on `(market_id, market_day)` of `daily_ledger`; a
  seller's net earnings: `(market_id, seller_id, market_day)`. Rebuild one seller day of it:
  `ledger_entries (market_id, market_day, seller_id)`.
- Shopping funnel: the snapshot's look-back (28 days) and the read of a period and the one before
  are primary key ranges on `(market_id, market_day)`.
- Zero-result searches: the snapshot's look-back reads `search_snapshot_days` by its primary key
  range; the read of a period reads both tables by `(market_id, market_day)` ranges (at most 13
  months of a few rows a day).
- Abandoned carts: the snapshot's check of yesterday and the read of a period and the one before
  are primary key lookups and ranges on `(market_id, market_day)`. The count itself is cart's: its
  two aggregates (lines grouped by currency and quantity, and a count of carts with a line) over the
  carts selected on `carts (market_id, last_changed_at)` and their lines through the
  `cart_lines (market_id, cart_id, offer_id, variant_id)` unique index; no cap, no rows in memory.
- Ledger readiness (7 days): `seller_orders (market_id, paid_day, seller_id)` and
  `ledger_entries (market_id, market_day, seller_id)`, filtered on kind; then the seller orders
  not paid in the window by primary key. `ledger_entries (market_id, seller_order_id)` serves
  lookups by seller order.

## Month end packages (`20261225194000`)

- `month_end_packages`: one row per request for the package of a month and what came of it (`waiting`, `ready`, `unchanged`, `failed`). A
  `ready` row is a version: number, key, size and SHA-256 of its zip, and `figures` (JSONB, the lines and one fingerprint a part). The row never
  changes after that, but for `purged_at`; a trigger holds it for every role. No row is deleted.
- Indexes: `(market_id, month, requested_at)` for the page, unique `(market_id, month, version)`, and one waiting request a month (partial unique).
- Growth: some tens of rows a year in a Market.
- NOT rebuildable: an older version says what was known then. Row and file stay in backup scope.

## Retention and later work

- `ledger_entries` and `daily_ledger` hold ids and money only; like the rest, derived data the
  ledger backfill rebuilds (reset its `backfill_progress` row).
- `delivery_costs` is derived data too: its own backfill rebuilds it, except a region whose quote is
  gone and that `seller_orders` does not hold either.
- `order_net_revenue` and `platform_credits` are derived data: the backfills of net revenue PR 2.2
  read them again from their owners. Ids and money only.
- `seller_tax_facts` is derived data, but for `seller_zone`: rebuilt from ordering, a row gets the zone the seller has on that day.
- `seller_monthly_goals` is authored data: keep it like the other modules' settings; a goal is
  changed in place, never removed yet (FE-20261125-seller-goal-remove).
- The rollups and facts are derived data: kept as long as the dashboards show history, rebuilt by
  the backfill if lost. No personal data is stored (no customer, account or address id, no postcode; the delivery state is a region code only).
- `daily_engagement` is NOT rebuildable: the behaviour behind a day is deleted by opt-out, erasure
  and engagement's retention purge (guests 30 days, accounts 12 months). It is aggregate only and
  kept as long as the dashboards show history (custom ranges reach 13 months); a lost row stays
  lost, a down migration loses the history beyond the 28-day look-back.
- `daily_zero_result_searches` is NOT rebuildable either (search keeps its notes 35 days, engagement
  its behaviour 12 months at most); aggregate only (a text at least ten customers searched). No purge
  yet: a 13-month purge is FE-20261125-reporting-zero-result-searches-retention.
- `daily_abandoned_carts` is NOT rebuildable either: a cart's state at a past day's end cannot be
  read again (carts change and are purged: guests after 7 days, signed-in after 90). Aggregate only,
  kept as long as the dashboards show history; a down migration loses all past days.
- `guest_sign_up_days` is NOT rebuildable: identity deletes the rows behind a day once it is counted. Kept 13
  months, purged by the same job; a down migration loses all of it.
- `seller_sign_ups` is NOT rebuildable: identity deletes a sign-up after 35 days and an abandoned file is purged. Kept 14 months,
  purged by the job that fills it; a down migration loses all of it.
- `inbox` rows have no purge yet, the same as the other modules' inboxes; the shared inbox
  retention, when it is added, covers this one too.
- Revisit partitioning `sales_entries` and the rollups by `market_day` when a table passes about
  50 million rows.
