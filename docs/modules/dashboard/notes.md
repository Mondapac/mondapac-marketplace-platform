# dashboard (panels' dashboards: composed reads)

Tier C (reads only; no tables, no money, no personal data of its own). No G1/G2 (speed mode); the
owner chose option B of the dashboards upgrade on 2026-11-22. Design:
`design/admin/dashboards-upgrade/dashboards-upgrade-fa.html` (project files), sections 2 to 4 and 6.
Architecture: ADR-0050.

## Phase 1: work-queue counts

- `GET dashboard/admin/work-queue`: every admin queue whose keys the admin holds.
- `GET dashboard/seller/tasks`: the seller's own tasks (own store only).
- Each queue is a `WorkQueueSource` bound in `dashboard.module.ts` to its owner's facade method.
- Levels and default overdue ages: critical 1 h (or the queue's own deadline), today 48 h, review 7 d.

## Seller KPIs: panel (phase 6, PR 17)

The seller home shows, below "Needs attention", the KPI section (`apps/seller/src/dashboard/kpis`),
read only when the session holds `ordering.seller-order.view`:

- Period switch (Today, 7 days, 30 days, This month) kept in the address (`?period=`), so the
  server renders the figures; an unknown value falls back to 30 days.
- Eight cards with the change against the previous period: sales (with a sparkline), paid orders,
  average order value, refunded, refund rate, shipped on time, units, cancelled. The change is
  `n/a` when the previous figure is zero or its period had fewer than five paid orders; colour
  follows better or worse (refunds and cancellations up are bad), and the words say it too.
- Sales chart with a dashed previous period and "View as table"; top categories (named from the
  public category tree, "Other categories" when unnamed); store health from `sellers/own-health`
  (links to Performance). Recent orders stay as the existing "Recent orders" card.
- A failed read says "could not be loaded" in its own card or cards, never a zero.
- Deferred: top products (FE-125), seller net earnings (FE-126), on-time with overdue unshipped
  orders (FE-127), average rating and next payout in the health card (FE-128), a relative
  "updated N min ago" (FE-129; the chart card already says the Market zone and the update time).

## Deferred

Tracked in the central register (FE-066 to FE-081), among them: overdue thresholds editable in admin
Settings, and counts from a read model if the work queue's p95 grows. Also FE-095: a delivery-by
promise for instant and same-day orders once shipped (today only their ready-by time is a promise).

- A queue's count and its overdue part are two statements, so a row settled between them
  can leave overdue above count for one read, which the composer refuses as malformed
  (FE-20261225-work-queue-count-one-snapshot).

## Review notes (PR 1225)

- Only a platform admin acting as themselves reads the admin work queue (`isPlatformAdminActor`), so
  a cached count never reaches an acting-as session (Hassan, security).
- A late queue's signal is aborted; owners check it before they start a read, and again between
  rounds of reads (ordering's late count).
- Single flight: concurrent requests with one cache key share one read of the owner (Sajad, QA).

## Review notes (PR 1226, ordering counts)

- Late rule per delivery method, from the promises an order records (port doc of
  `WorkQueueCountReader.lateDeliveries`): scheduled on the window end, the others on the ready-by
  time; a shipped instant or same-day order is not late (FE-095) (Sajad, QA).
- Seller accept flow (30 Nov 2026): the ready-by time counts from the seller's acceptance
  (`accepted_at` plus the frozen minutes; equal to `paid_at` while the Market's acceptance step is
  off). An order still waiting for its seller is neither late nor due today: its acceptance deadline
  is the phase 2 timeout queue. Scheduled orders keep their window rules.
- The open scheduled orders have a partial index on (market_id, delivery_window_end); the per-minutes
  counts stay in Prisma, not one raw statement (Mojtaba, database).
- The database spec counts under a tenant of its own, so its counts are exact (Sajad, QA).

## Catalog, pricing and sellers queues (PR 3)

- Each owner answers through its own `*WorkQueueFacade` and one use case per queue, gated by the
  key of the queue's own list, through the shared `countAdminWorkQueue` (platform/work-queue):
  platform admins acting as themselves only, one read-only unit, `access.unavailable` on abort or
  failure.
- Today: seller applications (`sellers.seller.view`; pending business-file revisions, by creation),
  Offers pending first publication and product revisions (`catalog.product.view`; by submission),
  price holds (`pricing.price-hold.view`; regular and special records pending review, counts only),
  the seller health queue (`sellers.seller.view`; a snapshot of the queue's own read: no overdue,
  no oldest). Review: brand merge groups (`catalog.brand.read`; shared by every Market) and
  category proposals (`catalog.category-proposal.decide`).
- Each count runs on the partial index its list already reads; no migration.
- The category-proposal count reader is on the shelf-isolation allow-list (CAT-52): it reads a count
  and the earliest `created_at`, never a name or a shelf.
- There is no attribute-proposal queue in catalog yet, so the design's "category and attribute
  proposals" row counts category proposals only.
- Known limits (Sajad, QA; Hassan, security): the health-queue count stops at the queue's bound
  (`UNHEALTHY_QUEUE_MAX`, 200) as its list does, with no "200+" mark yet; the brand-merge count takes
  every open group while its list pages them. A failed count logs its error class
  (`work-queue.count-failed`), never the message.
- The readers' statement specs pin each where clause (status, scope, Market, age column, strict
  `lt`), so a count that drops its Market filter fails there; the database spec runs them on
  PostgreSQL.

## Security and certification queues (PR 4)

- Critical, live (never cached): `catalog.claims-without-certificate` (`catalog.product.view`) and
  `security.open-alerts` (`security.centre.view`). Review: `certification.seller-certificates` and
  `certification.product-certificates` (each its review list's view key).
- Claims without a certificate (definition by Hadi, product owner): the Offer tags of every type
  that are `active` with `valid_until` before now, so a buyer still sees the badge after the
  certificate has expired. These are incidents, so every one counts as overdue. `oldestAt` is the
  earliest validity end that has passed. The count lives in catalog, which owns `offer_tags`.
  `rechecking`, `suspended`, `pending-publish` and `removed` tags show no badge and are not
  counted. A separate "stuck re-evaluation" signal for long `rechecking` tags is FE-107.
- The incident count reads a new partial index, (market_id, valid_until) WHERE status = 'active',
  built CONCURRENTLY.
- Certificate reviews wait from their pending submission's `submitted_at`, because a renewal leaves
  the certificate's `status_changed_at` unchanged.

## Payments and payout queues (PR 5)

Definitions by Hadi (product owner), 22 Nov 2026. Each count is scoped to the caller's Market.

- Critical, live: `commission-payouts.disputes-due` (`commission-payouts.dispute.view`). It counts
  the cases in the `needs-response` bucket whose response is due within 24 hours, past due
  included. Overdue means the deadline has passed. `oldestAt` is the nearest deadline, so the row's
  link sorts the Disputes list by due date, the one exception to "oldest first". The
  `under-review` and `decision-needed` buckets have no response deadline and are not counted.
- Today, with their own 1-hour age limit (`WorkQueueSource.staleAfterMinutes`, design section 2):
  - `ordering.failed-payments` (`ordering.order.view`): orders cancelled `payment-failed` or
    `provider-failed` within the last 24 hours.
  - `payments.failed-webhooks` (`payments.customer-payment.view`): Stripe events still not applied
    an hour after they arrived, plus events given up (`outcome = 'failed'`) within 7 days.
    `rejected` events are not counted. No admin list exists yet (FE-110).
  - `commission-payouts.failed-payouts` (`commission-payouts.payout.view`): payouts in `failed`
    within 7 days. Their items are planned again automatically, and transfer failures in payments
    are not part of this queue.
- Today, with the default 48 hours: `payments.restricted-accounts`
  (`payments.connected-account.view`), since the account's last update, and
  `commission-payouts.payout-holds` (`commission-payouts.settlement.view`), every active hold since
  it was placed.
- Failed payments, webhooks and payouts have no handled state, so they count over a rolling
  window (FE-108). The windows and age limits are constants for now and become Market settings
  later (FE-109).
- Two new partial indexes, each built CONCURRENTLY in its own migration: the cancellations for a
  failed payment on (market_id, cancelled_at), and the given-up Stripe events on
  (market_id, received_at).
- Growth (Mojtaba, DB): the failed-payout count reads every failed payout of the Market and checks
  the 7-day window on each row. Add a partial index on (market_id, state_changed_at) WHERE
  state = 'failed' once a Market holds about 10,000 failed payouts. The restricted-account and
  due-dispute counts read every row of their Market's state or bucket; revisit at about 50,000
  sellers, or if the `needs-response` bucket stops being small.

## Seller tasks (PR 6)

`GET dashboard/seller/tasks` (`ViewSellerTasks`, rule `own-resources`, not-approved `allow`; each
queue's owner applies its own seller-state rule). Always the session's own seller: every owner use
case reads the seller id from the session through `countSellerWorkQueue` (platform/work-queue),
never from input. A customer or an admin acting as themselves is `access.denied`; a seller session
that carries the acting-as marker (Login as Seller, SEL-08) is allowed, as the seller reads are.
Counts are cached per seller and access state, except the live queues.

| Key                                       | Level          | Key needed                         | Definition                                                                                                                                                                                                                                                                                          |
| ----------------------------------------- | -------------- | ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ordering.late-orders`                    | critical, live | `ordering.seller-order.view`       | The admin late-delivery rule for this seller only. Overdue: past the promise by more than 1 hour.                                                                                                                                                                                                   |
| `ordering.awaiting-acceptance`            | critical, live | `ordering.seller-order.view`       | Paid orders the seller has not accepted or rejected yet (confirmed, `to-ship`, not cancelled, not refunded in full). They have no ready-by time yet, so none is also late (no double count). Overdue: the acceptance deadline has passed; `oldestAt`: earliest payment.                             |
| `commission-payouts.dispute-reply-needed` | critical, live | `commission-payouts.earnings.view` | Cases in `needs-response` whose dispute holds one of the seller's orders (active dispute holds). Overdue: the seller's own deadline passed; `oldestAt`: the nearest one (never the bank's date; commission-payouts notes, "What a seller sees of a dispute").                                       |
| `payments.payouts-blocked`                | critical       | `payments.payout-account.view`     | 0 or 1: the seller's account is `restricted` or `payouts_enabled` is false (onboarding not finished counts too). No account: 0. Overdue 0; `oldestAt`: the account's last update.                                                                                                                   |
| `ordering.to-ship-today`                  | today          | `ordering.seller-order.view`       | Paid, `to-ship`, not marked ready, not refunded in full; accepted with a ready-by (acceptance plus the minutes) from now to the end of the seller's local day, or a scheduled window that starts that day and has not ended. Never late (no double count). Overdue 0; `oldestAt`: earliest payment. |
| `ordering.pickups-uncollected`            | today          | `ordering.seller-order.view`       | Pickup orders marked ready, not collected. Overdue: ready since before 48 hours; `oldestAt`: earliest ready time.                                                                                                                                                                                   |
| `commission-payouts.payout-holds`         | today          | `commission-payouts.earnings.view` | The seller's active payout holds (dispute holds included). Overdue: placed before 48 hours.                                                                                                                                                                                                         |
| `reviews.unanswered`                      | review         | `reviews.seller.view`              | The Reviews list's `unanswered` view: published reviews without a published reply of the shop. Overdue: published before 7 days.                                                                                                                                                                    |

- The seller's day is the seller's approved operating zone (sellers `operatingZones`, read before
  the unit); before the seller has an approved file it falls back to the Market's zone.
- commission-payouts has no seller dispute key: the two money queues use
  `commission-payouts.earnings.view`, the module's one seller read key, while the dispute and hold
  lists are `own-resources`. A member without that key does not see these two queues.
- New partial index `seller_orders_market_id_seller_id_open_idx` on (market_id, seller_id) WHERE not
  delivered, paid and not refunded in full, built CONCURRENTLY in its own migration. It serves
  the three ordering seller counts.
- Dropped: `inventory.published-out-of-stock`. Whether an Offer is published is catalog data and
  the stock is inventory data, so a count would need both modules (no cross-module join).
  Inventory's availability signals carry no publication state.
- Deferred: low stock, changes requested on an Offer, certificate expiring, a delivery-by promise
  for shipped instant and same-day orders (FE-095), and the thresholds as Market settings (FE-109).
- Growth (Mojtaba, DB): the unanswered-review count of a seller with many reviews anti-joins
  `review_replies`, which has no index leading on `seller_id` (the Reviews list's own query shape);
  revisit near 1 million replies with a partial index (market_id, seller_id, review_id) WHERE
  status = 'published'. The scheduled counts of a large seller read the Market-wide window index
  and filter by seller; the next step, if measured, is a partial index (market_id, seller_id,
  delivery_window_end) of the open scheduled orders.

## Seller KPIs: API (phase 6, PR 16)

`GET reporting/seller/kpis?period=today|7d|30d|month` (default 30d), owned by `reporting`
(`ViewSellerKpis`; the dashboard module composes nothing here). Always the session's own seller
(`sessionSellerOf`, never an id from input; a customer or an admin acting as themselves is
`access.denied`), key `ordering.seller-order.view`, denied while the seller is not approved. Days
are the Market's (ADR-0005); the previous period is as long and just before (month: the same
number of days of the previous month, cut at its end).

- Figures come from `reporting.daily_seller_sales` and `daily_category_sales`; every statement
  carries Market, seller and currency (the database spec holds a canary seller and a canary
  Market). Money is a decimal string of minor units; sales are goods with and without GST,
  shipping apart. Refunds are the money refunded in the period, on the refund's day.
- Shipped on time counts shipped orders only. An unshipped overdue order is a task (card "Today's
  tasks"), not yet part of the rate (the rollup has no day for it; FE-127).
- Top categories, not top products (FE-125): reporting keeps category, not product, facts. The panel
  names a category from the public category tree.
- Seller net earnings (sales minus commission and refunds) wait for a commission fact in reporting (FE-126).

## Phase 2: action centre UI (PR 7, admin)

- The admin dashboard opens with the "Needs action" card (`packages/ui` `WorkQueueCard`, words and
  links in `apps/admin/src/work-queue/queues.ts`). It replaces the four "Needs attention" figures,
  which counted a first page and showed "50+". Every critical queue shows; the five most urgent
  today queues show and the rest fold into one line; the review queues fold into one line; empty
  queues are summed up as "All clear". Urgency: a queue that could not be read first, then the
  most overdue, then the oldest, then the most items.
- Each row says where it stands in words as well as colour (Reza, UI/UX): "Incident" for listings
  claiming a certificate without a valid one, "Due in 6h" or "Overdue" for disputes (their
  `oldestAt` is the nearest deadline; "Overdue by 30m" once it passed), else the count says
  "17 · 5 overdue" with "Oldest 3d" in the critical tone, "Overdue 1h" when every item is
  overdue, or "Oldest 9h". Folded lines keep the overdue count and tone, and never show 0 for
  queues none of which could be read. A queue in its
  normal state has a neutral dot (Jafar). A failed queue says "Couldn't load", never 0, and does
  not link. On a phone only the critical group stays open.
- The read is made only when the session holds the key of at least one queue the panel knows; a
  key the panel does not know (a queue added to the API first) is left out. Without any, the
  full page says there is no access (never "All clear"). `queues.spec.ts` checks the panel's
  keys, levels and order against `dashboard.module.ts`.
- `/work-queue` is the full page, a super list without saved filters and without row selection
  (john's choice, 22 Nov 2026; FE-119): views (needs action, all, per level) with counts, search
  by queue name, a state filter with chips, sort (most urgent first by default: level, then the
  card's order; "Waiting since" sorts by age and leaves the disputes, whose time is a deadline,
  last), the column picker,
  CSV and XLSX export of the rows on show, the phone layout. It reads the queue once (about twenty
  rows), so there is no footer. `?view=` opens a view (the card's folded lines use it).
- Not yet: deep links that open each list oldest first (FE-120), lists for three queues that
  have none (FE-121; failed webhooks is FE-110), refresh without a reload (FE-122).

## Phase 2: action centre UI (PR 8, seller)

- The seller dashboard opens with "Today's tasks" (the same `WorkQueueCard`; words and pages in
  `apps/seller/src/work-queue/queues.ts`): every urgent task, today's tasks, the review task, and
  "All clear" for empty ones. There is no full page: the seller has seven tasks at most, and each
  row links to the page where it is done (orders, earnings, payout account, reviews).
- "Payouts paused or not set up" counts an account whose setup is not finished as well as a
  restricted one, so its words name both; its status is "Fix payout details".
- A dispute's hold is counted in both "Disputed payments to contact us about" and "Payouts on hold,
  disputes included"; the hold row says so.
- "Orders to ship today" shows its count with no age. Design section 3 shows "Next by 2 pm", but
  the API gives the earliest payment as `oldestAt`, and how long ago an order was paid is not what
  the seller acts on. The next ready-by time is FE-123.
- The groups are "Urgent", "Today" and "When you have time" (the admin card says "Critical"): a
  seller reads a task, not a severity. The seller has three today tasks, under the card's limit of
  five, so "top N of M" and "N more tasks" stay in the messages only for a task added later.
- A member who may view the payout account but not manage it still reads "Fix payout details";
  the page then says who can change it. Accepted for now (Reza, UI/UX).
- The review task opens the Reviews page on every review: the page did not read a view from the
  address (FE-124). Since reviews v2 phase 7 it does: the task links to `/reviews?view=unanswered`.
- `queues.spec.ts` reads the API's bindings as text and checks every seller task's key, level,
  order and permission, as the admin panel does.
- The "Needs attention" figures stay until the seller KPI strip (phase 6) replaces them.
- Deferred: "Published but out of stock" (FE-113), the folded low-stock, changes-requested and
  certificate tasks (FE-114), the ready-by time of today's orders (FE-123), the Reviews page
  opening on "Unanswered" from the task (FE-124).

## Admin KPIs (phase 5)

`GET dashboard/admin/kpis` composes reporting's `REPORTING_KPI_FACADE` (operations and finance, one
section each), asked only behind `ordering.order.view` and `commission-payouts.settlement.view`,
each with a 1.5 s limit and its own `error` state. `Cache-Control: no-store`; nothing is cached in
the dashboard. The numbers and their definitions are in `docs/modules/reporting/notes.md`.
Dashboard imports `ReportingModule` through its index only (`nothing-imports-dashboard` still holds).

### Admin KPI strip (phase 5, PR 15): scope against the design mock-up

The strip shows GMV (incl. GST, excl. GST in its scope line), net sales, average order, refunded
(amount and rate), paid orders, cancel rate, shipped on time and refund count, with the GMV chart.
Against the mock-up: net revenue and take rate wait for the commission ledger (FE-130), new buyers
for the ordering facade (FE-061), and the cancel rate and refund count were added because they
come from the same rollup. Marketplace health, top sellers and categories and the order flow are
separate PRs. The period is the `?period=` query of the home page; the skeleton and the error
state show only the figures the session's keys allow.

## Admin KPI and finance additions (dashboards v2, phase 1, PR 6)

`GET dashboard/admin/kpis` gains, under the same rule (`own-resources`, a platform admin acting as
themselves) and the same 1.5 s limit and `error` state per number:

- `ordersByStatus` (key `ordering.order.view`): reporting's `marketplaceOrderStatus`.
- Net revenue and take rate were here as `finance.kpis.net`; now their own section, see "Net revenue
  and commission".
- `health` (the supply and health card), each number asked only under its owner's key and checked
  again by its owner: `listings` (search `liveListings`, `catalog.product.view`),
  `certificatesExpiring` (certification `expiringCertificates`,
  `certification.seller-certificate.view`), `payoutsOnHold` (commission-payouts `payoutHolds`,
  `commission-payouts.settlement.view`), `disputeRate` (commission-payouts `disputesOpened`,
  `commission-payouts.dispute.view`, AND `ordering.order.view` for its denominator). `health` is
  null only when the viewer holds none of these keys.
- The dispute rate waits for the orders-by-status answer: its chargebacks are counted over that
  answer's instant window and divided by its paid count, so both sides cover the same Market days.
  When orders by status failed the rate is `error`. Worst case the two waits add up (2 x 1.5 s).
- Every owner answer is a count; no id, name, amount or reason of another module reaches the
  dashboard. The definitions are in `docs/modules/reporting/notes.md` (dashboards v2, PR 6).
- Load (measured in Mojtaba's review): one admin dashboard load sends about 25 statements over 12
  read-only units and fills the shared 10-connection pool (`DATABASE_POOL_MAX`) for about 0.4 s.
  If many admins use it at once, the fix is to queue or share the dashboard's reads (single-flight
  per Market and period), not to add indexes.

### Seller dashboard v2 (dashboards v2, phase 1, PR 8)

The seller home page is one `DashboardGrid` (12 columns; phone order KPI cards, tasks, the rest).
Shared pieces: `KpiCard` in `packages/ui/src/dashboard` (coloured icon tile, "?" definition,
`note` for a figure that is withheld, `highlight` for the one main card), `GridItem` hides itself
while it has no content, `StatCardSkeleton as="div"` is the KPI card's twin. Cards and sources:
Sales and Seller orders paid (`reporting/seller/kpis`), Net earnings (`reporting/seller/net-earnings`,
earnings key; no number until a week of ledger records, FE-066), Next payout
(`commission-payouts/seller/payouts/next`), sales chart with a Sales/Orders switch (same KPI read),
store health ring (`sellers/own-health`), top categories (KPI read; per-product ranking FE-20261124-seller-top-products-per-offer),
stock watch (`inventory/seller/low-stock`; best sellers first FE-20261124-seller-stock-watch-best-sellers-first), today's tasks and recent
orders (existing reads). `GET reporting/seller/net-earnings?period=` is new: session seller only,
key `commission-payouts.earnings.view`, `ready:false` with `netEarnings:null` until ready, money as
a minor-unit string. Screenshots: `apps/seller/test/dashboard-shots` (not part of CI).

### Slim seller dashboard, step one (seller panel upgrade 0.6)

This replaces the seller parts of the sections above where they differ. The page answers two
questions: what needs doing now, and how sales go.

- Gone from the page, with their reads: Store health (it lives on Performance), Recent orders (it
  lives on Orders) and Quick actions (all of them are in the menu).
- One order for the phone, reading and Tab: notices, today's tasks, period and Export, headline
  figures, sales chart, monthly goal, then top categories and stock watch. It is the order in the
  page: below `xl` (1280 px) nothing is moved, because beside the menu a third of a narrower page
  is too tight for the tasks and the goal. From `xl`, `order` puts the period on the title's row, the tasks beside the chart and the goal under them (`apps/seller/src/dashboard/layout.ts`).
- Top categories and Stock watch stay in the last row beside the goal until their new places are
  ready (FE-20261224-seller-dashboard-step-two). The spans follow the cards a member's keys allow,
  so an absent card leaves no hole, and the chart takes the height of the card beside it
  (`LineAreaChart` `fill`).
- No task waiting: the card is one short row (`data-tasks-clear`); the goal then moves up beside the
  chart. A task that could not be read counts as waiting, so it is never hidden behind that row.
- The health notice shows only for a scored `at-risk` or `unhealthy` store. A new store, too little
  data or a failed read shows nothing. `sellers/own-health` needs no key and is read with the
  notices, not with the figures, so a member without the orders key sees it too, and neither it nor
  the other notices wait for each other.
- A member whose role has no figures and no stock watch reads "Your role has no figures here" with a
  button to the first menu section they may open (the menu's own rule; Performance only when there
  is nothing else).

### Orders by state (dashboards v2, phase 2, PR 1)

`GET dashboard/admin/kpis` gains the section `ordersByState` (key `ordering.order.view`, null without
it, `status: error` when it fails or takes over 1.5 s): the seller orders paid in the period by the
state they were delivered to (a pickup counts in the store's state), from `reporting.seller_orders.
delivery_state` only; no postcode is read. Up to eight states, biggest first (ties by code), the
rest summed in `other`, orders with no state recorded (placed before delivery quotes were kept, or
before the history backfill reached them) in `unknown`, never folded into a state. Below five paid
orders no share is shown (`not-enough-data`). "Paid" counts every paid seller order, cancelled ones
included, like `ordersByStatus.paid`; the card must not read as live orders. The card is built in the phase 2 cards PR.

### Shopping funnel (dashboards v2, phase 2, nightly engagement)

`GET dashboard/admin/kpis` gains the section `shoppingFunnel` (key `ordering.order.view`, null
without it, `status: error` when it fails or takes over 1.5 s): reporting's
`marketplaceShoppingFunnel`, from `reporting.daily_engagement` only. Steps `viewed`, `carted`,
`checkedOut`, `paid`, each with `count`, `rateBp` (of the step before), `change` and `rateChange`
against the period before; `recordedDays` of `periodDays` (a day's row is written once by the hourly job,
at least 2 h after the Market day ends, so today has none). `not-enough-data` below 20 viewers in the period; a step under 5 is
`count: null` with its rate (never 0), and so is every step after it; change `na` when the period
before had under 20 viewers. Counts are customer-days (each day's distinct customers summed): the
card's "?" must say so (true distinct over a period: FE-20261125-dashboards-funnel-distinct-over-period).
The "?" must also say that steps under 5 are hidden in each answer, not that small numbers can
never be worked out (two overlapping custom ranges can recover one day's small count; Hassan L1,
accepted, `docs/modules/reporting/notes.md`).
The seller's "Product funnel" card has no API yet (FE-20261125-dashboards-seller-product-funnel), so
the seller KPI endpoint is unchanged. The card is built in the phase 2 cards PR.

### Reviews of the last 30 days (dashboards v2, phase 2)

`GET dashboard/admin/kpis` gains the section `reviews` (key `reviews.settings.view`, a protected
platform key, so only the Platform Administrator; null without it, `status: error` when it fails
or takes over 1.5 s): reporting's `marketplaceReviews`. It is always the last 30 Market days
(today included) against the 30 before, whatever `period` the page asks for; `period` in the
section names both ranges. `kpis.status` is `off` while reviews are off in the Market (the default
until an admin switches them on: the card says so and links to the switch, it is not an error),
`not-enough-data` below 5 reviews (`minimum`; nothing else is given), else `available` with
`reviews`, `averageTimes100` (433 is 4.33 stars), `histogram` (reviews of 1 to 5 stars),
`lowStarShareBp` (1 and 2 stars ÷ reviews; 10000 is all) and the changes against the 30 days
before (`na` while that period had under 5 reviews). Counts only, read live from the reviews module
(nothing is stored in reporting): no text, author, product or seller. A review hidden or removed
later stops counting; one published again counts in the window of its last publication. The card
is built in the phase 2 cards PR. Reviews waiting in moderation and unanswered reviews are not in
this section; since reviews v2 phase 7 they are the work-queue rows `reviews.disputed`, `reviews.held` and
`reviews.reported` (FE-20261125-dashboards-reviews-moderation-backlog, done).

### Zero-result searches (dashboards v2, phase 2)

`GET dashboard/admin/kpis` gains the section `zeroResultSearches` (key `catalog.product.view`, null
without it, `status: error` when it fails or takes over 1.5 s): reporting's
`marketplaceZeroResultSearches`, from the nightly rows only. `queries` (at most ten, most searches
first): `query` (the folded text; render it as a plain text node, never HTML or markup and never a
link, Hassan I4), `searches` (every search of the text by the counted customers on the days of the
period it found nothing at least once, including that day's searches that found something, Hassan
I3), `searcherDays` (each kept day's distinct signed-in searchers summed)
and `days`; `recordedDays` of `periodDays`. `not-enough-data` (`minimumSearchers: 10`) when no text
was searched by at least ten distinct customers on one day of the period. The "?" must say that a
text appears only on days at least ten customers searched it and that searches count on days it
returned nothing. The mock's "Top searches" card with a no-result share is
FE-20261125-dashboards-top-searches-no-result-share. The card is built in the phase 2 cards PR.

### Discount cost (dashboards v2, phase 2)

`GET dashboard/admin/kpis` gains the section `discountCost` (keys `commission-payouts.settlement.view`
and `promotions.promotion.manage`, both, null without either: spend is for promotion managers, so the
default Viewer, which holds the money key and promotion view, does not see it; owner's choice of
25 November; `status: error` when it fails or takes over 1.5 s; null too when
promotions refuses the key): reporting's `marketplaceDiscountCost`. The discounts of the orders whose
payment was confirmed in the period's Market days that still stand, with GST (`amount`), Mondapac's
and the sellers' shares (`platformShare`, `sellerShare`, `platformShareBp`), per kind (`promotion`,
`first-order`, `free-shipping`, since marketing plan PR 1.6 `coupon` and since PR 3.6 `seller-referral` (commission not taken, only where the Market gives such rewards or the period has some; no discounted order) and since PR 6.3 `points-reward` (what buyers took with points: coupons used and store credits given; only where the period has some), each with `uses`, `amount`, `platformShare`, `shareBp`; zeros listed;
a kind of 1 to 4 uses has every figure null, and the shares of the kinds shown add up to 100.00%),
`change` and `previousAmount` against the period before (`na` below 100.00 of the currency before), and
`released`: the orders of the period refunded or cancelled after payment and the discount they gave
back (already left out of `amount`; null for 1 to 4 orders). Since marketing plan PR 0.8 `released`
is cancelled orders only, `returned` is what refunds gave back (same shape and rule),
`refundsCounted: false` says that refunds are not known yet, and `gmvShareBp` is `amount` as a share of
the period's GMV. `not-enough-data` below five
discounted orders. The money base of the change is 10,000 minor units in every currency (100.00 AUD,
10,000 JPY); scaling it per currency is deferred with the other KPIs
(FE-20261125-dashboards-money-base-per-currency). The card's "?"
must say the amounts include GST, while net revenue subtracts the
platform-funded part without GST, on goods only. Top promotions by cost and the seller's own discount cost are
deferred (FE-20261125-dashboards-top-promotions-by-cost, FE-20261125-dashboards-seller-discount-cost).
The card is built in the phase 2 cards PR.

### New buyers and running discounts (marketing plan PRs 0.8 and 0.9)

Two more sections with the keys of `discountCost`, null without either: `newBuyers`
(`?sections=new-buyers`) and `runningDiscounts` (`?sections=running-discounts`). What they count is in
reporting's notes, "Analytics > Marketing". What the answer means:

- Every figure that can be missing has a `status`: `available`, `not-enough-data` (with `minimum`),
  `preparing` (the older orders are still being read) or, for `boughtAgain` only, `unavailable`. Show
  the words of the state, never a zero.
- `boughtAgain.group` is always there: the card names its dates.
- `firstOrderDiscount: null`: leave its two figures out. `orders.unknown` stays out of the bar and is
  said in words.
- A row with `source: market-setting` has no name and no promotion page; it opens Settings >
  Promotions. `type` gives its label. `budget: null` is "No limit".
- `sales: null` is "Not known"; `salesIncomplete` is a note under the figure.

Work queue: `promotions.budgets-near-limit` (level today) and `promotions.reviews` (level review,
overdue past the queue's age limit), both with `promotions.promotion.manage`, both cached. Since PR 3.7
also `promotions.referrals` and `marketing.seller-referrals` (level review): the referrals held for an
admin, each with the view key of its page, waiting since they were held or since the shop reached its goal.

The panel (PR 0.9, `apps/admin/src/analytics`): Analytics > Marketing has the cards Marketing cost (named
Discount cost until PR 1.6), New buyers, Running discounts and campaigns, Coupons and Sales by campaign link (next headings).

- What is off is absent, not zero: Mondapac's tile without a Mondapac share, a kind of discount with no
  use, and the two first-order figures while `firstOrderDiscount` is null.
- The API sends the counts of new buyers and of first and repeat orders as they are. The panel holds
  1 to 4 of them back in words ("Not enough data yet"), and does the same with the share of buyers who
  bought again and the uses of a kind of discount.
- `released` is written as cancelled orders, `returned` as refunded orders. With `refundsCounted: false`
  the card says that discounts given back by refunds are still in the total.
- Running discounts is a table from 1280 px and a list below. A promotion's name
  opens its page, which needs the card's own key `promotions.promotion.manage`; "View discounts" and
  "View all" need `promotions.promotion.view`, a Market setting `promotions.settings.view`.
- Work queue: "budgets near limit" opens `/promotions?budget=warning`, "to review" opens
  `/review?type=promotion`. The first count includes the first-order discount's budget, which is a Market
  setting and so not in that list (FE-20261224-budget-queue-first-order). The queue asks for the manage
  key and the list for the view key, so a role with manage alone meets "no access" there (same item).

### Coupons (marketing plan PR 1.6)

The section `coupons` (`?sections=coupons`, keys of `discountCost`, null without either). What it counts
is in reporting's notes, "Coupons". What the answer means:

- `status: off`: coupons are off in the Market and nothing of them is left to tell. Show no card.
- Coupons taken with points are in none of these figures; they are the kind `points-reward`.
- `uses` and `amount` are the `coupon` kind of `discountCost`; `amount` is null for 1 to 4 uses. The
  counts come as they are and the panel says 1 to 4 in words.
- `publicUses`: uses of a code anybody may type. The bar compares the rest (generated codes and
  personal coupons) with `endedUnused`, because only those end one by one.
- `apology` is null without `promotions.promotion.view`, the key of the coupons list where each apology
  can be seen. Its `amount` is part of the amount above, and null for 1 to 4 uses; the count is shown.
- `now` is as of the read, whatever the period, and null while coupons are off or the tax ruling is
  missing. `endsSoonDays` is 7.

The panel: the card "Discount cost" is now "Marketing cost" with a row Coupons, and the dashboard's
Marketing highlight has the same new name for the same figure. The Coupons card is a row of its own
below Running discounts, so its absence leaves no hole. "View coupons" needs
`promotions.promotion.view`.

Deploy: the API first, then the panel at once; on a rollback the panel first. An older API refuses the
new section name, and with it the whole read of the Marketing page. An older panel has no words for the new kind `coupon`, and its cost card would show the raw text key.
The same order holds for `points-reward` (PR 6.3): the API can send it as soon as a points reward was given.

### Sales by campaign link (marketing plan PR 4.5)

The section `campaignLinkSales` (`?sections=campaign-link-sales`, the keys of `discountCost` and
`marketing.campaign.view`, null without one of them). What it counts is in reporting's notes. States:
`available`, `not-enough-data` (`none` says whether there was any, never how many), `too-many-orders` and `off` (a
Market without marketing). `countsLinks: false` (Australia now) comes with every state but `off`.

The panel: the third card of the first row from 1280 px, a row of its own below that; without the
campaigns key the first two cards share the row. While links are not counted the card says so, also
when partner codes or invites sold something. Email and push get their rows with PR 5.3 and 5.5.

Deploy: the migration of part 1 and the API first, then the panel; on a rollback the panel first, for
the same reason as Coupons.

### Referrals (marketing plan PR 3.10)

The sections `friendReferrals` and `shopReferrals` (`?sections=friend-referrals,shop-referrals`): the keys
of `discountCost` and `promotions.referral.view` or `marketing.seller-referral.view`, null without one of
them. What they count is in reporting's notes. States: `available` and `off`.

The panel: one card, the last row of the page, with a column for each half from 1024 px. A half that is off
or has no key is absent and the other takes the width; without both there is no card. A failed half has its
own "Try again". There is no sum of the two rewards: a held-back half could be worked out from it.

Deploy: the API first, then the panel; on a rollback the panel first, for the same reason as Coupons.

### The points program (marketing plan PR 6.9)

The section `pointsProgram` (`?sections=points-program`, read only by name): the keys of `discountCost` and
`loyalty.program.view`, null without one of them. What it counts is in reporting's notes. States: `available`,
`not-enough-data` and `off`. Points are digit strings.

The panel: the last row of the page, titled with the name of the points, or "Points program" before they have
one and when the card failed. The words are those of the points report. "View members" needs
`loyalty.member.view`; "Open the report" needs no key beyond the card's. On a phone the label of the warning
level has a line of its own. Both pages come with PR 6.6.

Deploy: the API first, then the panel; on a rollback the panel first: an older API refuses the name of the
section and the whole page fails.

### Delivery costs (delivery cost report, PR 1.4)

`GET dashboard/admin/kpis` gains the section `deliveryCosts` (key `reporting.delivery-report.view`,
protected, so the default Viewer gets null; `status: error` when it fails or takes over 1.5 s):
reporting's `marketplaceDeliveryCosts`, the totals of the delivery cost report for the same period.
`result` with `previousResult` (`previousDeliveries` 0: show n/a), `buyersPaid`, `courierCost`,
`freeDelivery` and `freeDeliveries`, `averageCost`, `notInResult` and `history` (not finished: older
deliveries are still being added). `costsToCheck` is the row "Higher courier costs to check": the open
deliveries whose replacement courier costs more than the cap, from ordering's `costOverCap` (the Cost
over cap tab of the Deliveries list), as they stand now whatever the period; null without
`ordering.order.view`, and `error` on its own when only it fails.

The dashboard's Delivery costs card (PR 2.2) went with the slim dashboard (PR 7, below): the report
page has its figures, and the costs to check stand above the report, read from this section.

### Monthly target and seller goal, with the month-end forecast (dashboards v2, phase 2)

API only; the cards come in the phase 2 cards PR.

- Market target: a Market setting `monthly-revenue-target` in the settings store (ADR-0026, the
  history table keeps every earlier target). Value `none` or `<currency>:<minor units>` in the
  Market's own currency. `GET` and `PUT settings/admin/monthly-revenue-target` (keys
  `settings.monthly-revenue-target.view` and `.manage`, unprotected; the view key is in the Viewer
  role, seed version 38). The change is the shared settings flow: version check, refused in
  acting-as, System requests review, revert, and the audit action
  `settings.monthly-revenue-target.changed` (money before and after). One standing target for
  every month until changed.
- Seller goal: table `reporting.seller_monthly_goals` (per seller and calendar month, version,
  docs/design/data/reporting.md). `PUT reporting/seller/monthly-goal` (key
  `reporting.seller-goal.manage`, a seller key the Seller Owner holds; denied while not approved;
  the session's seller only; this month or one of the next 12; audited as
  `reporting.seller-goal.changed`). Reporting owns it, not sellers: it is read only with
  reporting's figures and keeps the module to one schema; it is the one authored table of
  reporting (its down migration loses the goals).
- `GET dashboard/admin/kpis` gains `marketTarget` (keys `commission-payouts.settlement.view` and
  `settings.monthly-revenue-target.view`; null without both, `status: error` on failure or after
  1.5 s). `GET reporting/seller/kpis` gains `sellerGoal` (key `ordering.seller-order.view`, as the
  strip; null when refused, `status: error` on failure or after 1.5 s). Both are the current
  calendar month whatever the period.
- Revenue basis: the KPI one. Admin: GMV with GST (goods of paid seller orders on their paid day;
  refunds never lower it). Seller: sales with GST, the same basis per seller. Days and the month
  are the Market's (the rollups are by Market day), also for the seller goal: the seller's own
  zone is not used (FE-20261125-seller-goal-seller-zone). A goal cannot be removed yet
  (FE-20261125-seller-goal-remove); the Market target is one standing value, not per month
  (FE-20261125-market-target-per-month).
- Forecast (`reporting/domain/month-forecast.ts`): month to date ÷ time elapsed in the month ×
  length of the month, both exact time from the month's start to the next month's start in the
  Market zone (a month with a daylight-saving change is as long as it really is), half up. Always
  an estimate (`status: estimate`); `not-enough-data` while fewer than 3 whole Market days of the
  month are behind today (so from the 4th). With it: the whole month before, `progressBp`
  (to date ÷ target), `paceBp` (forecast ÷ target), `toGo` and `perDayToGo` (`daysLeft` counts
  today). A target in another currency than the Market's is shown as no target.

### Abandoned carts (dashboards v2, phase 2, nightly snapshot)

`GET dashboard/admin/kpis` gains the section `abandonedCarts` (key `ordering.order.view`, null
without it, `status: error` when it fails or takes over 1.5 s): reporting's
`marketplaceAbandonedCarts`, from `reporting.daily_abandoned_carts` only. `carts` and
`approximateValue` (Money as a string; null with mixed currencies) of `asOfDay`, the latest snapshot
day of the period, with `change` against the latest day of the period before (`na` below 5 carts
there), and `recordedDays` of `periodDays`. `not-enough-data` below 5 carts (no count, no value) or
with no snapshot in the period (the period "today" has none until tomorrow). The card must say
"about" for the value (prices when the items were added) and show the count as "untouched 24h+ as of
<day>", not as a total of the period. "Reminders sent" is not in the API
(FE-20261125-dashboards-abandoned-carts-reminders-sent). The card is built in the phase 2 cards PR.

### Phase 2 cards (dashboards v2, phase 2, cards PR)

The phase 2 sections now have cards. Admin (`apps/admin/src/dashboard/kpi-phase2.tsx`; shared card
pieces moved to `kpi-parts.tsx`), after the chart and Needs action: a row with Monthly target and a
column of Shopping funnel with a compact Abandoned carts card under it (as in the design); the existing row (sales by category, orders by status, supply
and health); Top sellers; then a row with Searches with no results, Orders by state and Discount
cost. Each card is left out when its section is null or absent (no key; the panel mirrors the API's
keys in `allowedOf`), shows an in-place error with a secondary "Try again" (reads the page
again) when its section is `error` or the whole
read failed, a skeleton while the read streams, and "Not enough data yet" in words (never 0) for
`not-enough-data`, a hidden funnel step ("Fewer than 5") and a held-back discount kind. Each has a
"?" with the rules the sections above ask for (funnel: customer-days and steps under 5 hidden in
each answer; searches: counted on the days a text found nothing, shown only when 10 or more
shoppers searched it in a day; discounts: with GST, unlike net revenue). The pace badge says it in words, not by colour only ("On pace for X%" at 100% or more,
"Behind pace: X%" below); the gauge's text alternative says the same figure as its centre; the
"Estimate" badge shows only with a forecast. Muted text on the tiles (`fg-muted` on `bg-muted`)
measures 5.2:1 light and 5.6:1 dark. A zero-result text is
rendered only as a React text node (no HTML, link or title attribute; tested with markup in it).
Orders by state shows the region code as the API sends it
(FE-20261125-dashboards-orders-by-state-names).

The target is edited on the dashboard: with `settings.monthly-revenue-target.manage` the Monthly
target card has an Edit button that opens a dialog (`target-editor.tsx`): it reads `GET
settings/admin/monthly-revenue-target` (version, review flag), sends `PUT` with the version, a note
where the area is reviewed (an amount takes a comma only as a thousands separator), or `target: null` to remove it, and reads the page again. The currency is
the Market's from the KPI section, because the settings read does not name it while no target is
set; a Settings page is FE-20261125-market-target-settings-page. Both routes were added to the admin
BFF.

Seller (`apps/seller/src/dashboard/kpis/seller-goal.tsx`): Monthly goal beside the sales chart, from
`sellerGoal` of the KPI read; left out when null, error in place with "Try again", "Set goal" or
"Edit goal" in the card header only with `reporting.seller-goal.manage`. The dialog sets this month's goal (`PUT reporting/seller/monthly-goal`
through the BFF, the version seen; future months are FE-20261125-seller-goal-future-months). The
panel cannot tell an acting-as session in advance: the API refuses it with 403 like a missing key,
and the dialog says the goal can only be set by the store owner signed in as themselves. The seller
new-versus-returning and product funnel cards have no API yet and are not built. Built in code first
under speed mode (FE-20261125-dashboards-phase2-cards-figma-backport). Screenshots:
`apps/admin/test/dashboard-shots`, `apps/seller/test/dashboard-shots` (not part of CI).

## KPI sections by name (analytics section, PR 1a)

`GET dashboard/admin/kpis?sections=finance,dispute-rate` reads only the named sections; the other
fields of the answer are null. Without `sections` nothing changes: every section but `net-revenue`,
`commission` and the highlights (next headings). The closed set and the keys of each name are one table, `ADMIN_KPI_SECTION_KEYS`
(`application/admin-kpi-sections.ts`); the panel's copy of the names is `KpiSectionName`
(`apps/admin/src/dashboard/kpi-types.ts`), passed to `startAdminKpis`.

- Names: `operations`, `finance`, `orders-by-status`, `orders-by-state`, `market-target`,
  `shopping-funnel`, `zero-result-searches`, `discount-cost`, `new-buyers`, `running-discounts`,
  `delivery-costs`, `abandoned-carts`, `net-revenue`, `commission`, `reviews`, `top-sellers`,
  `top-categories`, and the numbers of `health` one by one:
  `uncertified-listings`, `sellers-at-risk`, `listings`, `certificates-expiring`,
  `payouts-on-hold`, `dispute-rate`.
- An unknown (`enum`), repeated (`duplicate`) or empty (`required`) name, or the parameter given
  twice (`format`), is 400 `validation.failed` on `sections`.
- A section without its key stays null, unread, also when asked by name; the owner's use case checks
  the key again. Null therefore means "not asked for" or "no key", never a failure (`error`).
- `dispute-rate` reads the orders by status for its denominator and does not return them.
  `delivery-costs` brings `costsToCheck` with it, which also needs the orders key.
- A new section (the marketing plan's cards) adds its name and keys to the table, and to the panel's
  union: `admin-kpi-sections.spec.ts` compares the two.
- A page passes `startAdminKpis` only the names of cards its viewer may see.

## Net revenue and commission (net revenue, PR 3.1 and 3.2)

Two sections read **only when named**; rules, keys and reasons are in `docs/modules/reporting/notes.md`,
"Net revenue: the figure".

- `sections=net-revenue` fills `netRevenue` for a viewer with all three keys. Without one it is null and
  unread: ask for `commission` then, which needs only the money key. Never ask for both.
- `netRevenue.kpis`: `readiness` (the reason code), `current` and `previous`, `deltas` (`total`,
  `takeRateBp`) and `estimatedDeliveries`. A range is `complete` (`total`, `parts`,
  `creditsWithoutOrder`, `takeRateBp`) or `withheld` (`reason`, `missing`); `coverage` (`orders`,
  `counted`, `leftOut` by reason) is there in both.
- `parts`: `commission`, `deliveryResult`, `platformDiscounts`, `cashbackAndCredits`,
  `platformRefunds`, `fees`, `lostDisputes`. The last five are costs sent as positive amounts: the
  panel puts the minus, and never adds up.
- `commission.kpis`: `current` and `previous` (`amount` or `reason`, `orders`, `known`) and `change`.

In the panel (PR 3.2): `src/dashboard/net-revenue.tsx`, on the dashboard and on Analytics > Finance.

- `netRevenueSections(allowed)` names the one section to ask: `net-revenue` with the three keys,
  `commission` with the money key alone. The second viewer sees the card "Mondapac commission", and no
  Take rate card, no breakdown and no word about a missing part.
- A withheld range shows no amount and says why. `too-few-orders` reads "Too early to tell" when most of
  the orders left out still wait for a cost or a dispute, and "Not enough to tell" when most of them
  have a cost that will never be known.
- The breakdown shows the API's total, never a sum of its rows. `platformDiscounts` and
  `cashbackAndCredits` have no row at zero (offers a Market may have switched off); the other parts
  show $0.00. Under the table stands how many orders are left out and why.
- **Deploy order**: the API of PR 3.1 (2324), then the panel, then the API of PR 3.2; or all at once. A
  panel older than PR 3.2 fails on an answer without `finance.kpis.net`, and the new panel gets a 400
  for its section names from an API older than PR 3.1. A rollback goes the other way round.

## Analytics highlights: the light reads (analytics section, PR 1b)

One figure of each Analytics page and the one before it, for the dashboard's "Analytics highlights"
(drawn by PR 7, below). They are in the field `highlights` and are read **only when named** in
`sections`: a call without `sections` neither reads them nor pays for them, and answers
`highlights: null`. Each is `{ status, kpis }`, under its own 1.5 s limit, so one fails alone; null
without the keys. No new key: a tile shows with the key of its own figure.

| Name                       | Field           | Figure                                                | Keys                                                                   | Read                                                                         |
| -------------------------- | --------------- | ----------------------------------------------------- | ---------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `highlight-sales`          | `sales`         | The top category's share of sales, its sales and name | `commission-payouts.settlement.view`                                   | `reporting.view-marketplace-top-category`                                    |
| `highlight-orders`         | `orders`        | Shipped on time                                       | `ordering.order.view`                                                  | `reporting.view-marketplace-on-time-rate`                                    |
| `highlight-delivery-costs` | `deliveryCosts` | Delivery result                                       | `reporting.delivery-report.view`                                       | `reporting.view-marketplace-delivery-result`                                 |
| `highlight-sellers`        | `sellers`       | Sellers with orders                                   | `ordering.order.view`                                                  | `reporting.view-marketplace-active-sellers`                                  |
| `highlight-catalogue`      | `catalogue`     | Listings out of stock, now                            | `catalog.product.view`                                                 | `search.count-live-listings`                                                 |
| `highlight-customers`      | `customers`     | Viewers who paid (paid ÷ viewed)                      | `ordering.order.view`                                                  | `reporting.view-marketplace-viewers-who-paid`                                |
| `highlight-marketing`      | `marketing`     | Marketing cost                                        | `commission-payouts.settlement.view` and `promotions.promotion.manage` | `reporting.view-marketplace-discount-cost`                                   |
| `highlight-finance`        | `finance`       | Dispute rate                                          | `commission-payouts.dispute.view` and `ordering.order.view`            | `reporting.view-marketplace-paid-orders`, `commissionPayouts.disputesOpened` |
| `highlight-tax` | `tax` | Mondapac's GST to pay, collected and claimed back (both also on Analytics > Finance); its income of 12 months while not registered | `reporting.tax-report.view` | `reporting.view-marketplace-own-tax` |

- Each figure is the same number as its full card, with the same minimums: `not-enough-data` below 5
  orders (sales, marketing) or 20 viewers (customers); a null rate when nothing was shipped or paid,
  or fewer than 5 viewers paid. The change of a rate is in points and `na` against too few.
- The catalogue figure is of now and has no previous value: the tile says "Now".
- The delivery result has no percentage, since it can cross zero, and carries `history`: while older
  deliveries are still being added, the period before may be incomplete.
- In the panel: "Of N approved" on the Sellers tile needs the sellers key and comes from the sellers
  list; "% of GMV" on the Marketing tile is `amount` ÷ the GMV of `finance`, which the dashboard asks
  anyway and which needs only a key the tile already needs.

## The Analytics section of the admin panel (analytics section, PR 2)

`apps/admin/src/analytics/` holds the section; Sales was its first page. Finance and Marketing (PR 5)
are described below the list.

- `pages.ts` is the one list of the eight pages: icon, what opens each card, and `ready`. The menu,
  the palette and the page's own server check (`maySeeAnalyticsPage`) read it. A page opens when any
  one of its cards would show. To add a page: build its route, its cards and its Help text, then turn
  its `ready` to true; `nav.ts` and the menu texts need no change.
- `NavItem.allOf` (packages/ui): sets of keys that are only enough together, beside `anyOf`, in the one
  rule `permits`. `NavItem.paletteLabelKey`: the name in the palette ("Sales analytics").
- `renderAnalyticsPage` (server) checks the session, reads the period of the address (`?period=`,
  `from`, `to`, as the dashboard) and starts the KPI read with only the page's `sections`;
  `AnalyticsFrame` draws the title row, the period and Export (the daily report, Sales only: its three
  keys). The top bar and the browser tab say "Analytics / Sales".
- The cards are the dashboard's own, exported from `kpis.tsx` and `kpi-phase2.tsx`. New here: Refunded
  (more is worse) and Sales by category with a table (`sales.tsx`).
- Delivery costs (PR 6) is the delivery cost report, with its own read and its own Export, so it uses
  `renderAnalyticsShell` (session, page rule, place in the shell, period) without the KPI frame.
  `maySeeCard` asks the rule of one card. More: docs/modules/reporting/notes.md, "the report page".
- One minus sign: `kpiMoney`, `kpiMajor` and `kpiDelta` write U+2212, on the dashboard too.
- Orders (PR 3, `orders.tsx`): Cancelled and Refunded are rates of what happened in the period over the
  orders paid in it, each on its own day (`operations`: `cancelRateBp`; `refunds` ÷ `ordersPaid`, worked
  out in the panel with the API's rules for a change). Orders by status counts the period's own orders
  instead, so its counts can differ, and the definitions say so. That count has no fair comparison: the
  newest orders had less time to be cancelled or refunded. Below 5 paid orders there is no rate.
- Sellers (PR 3, `sellers.tsx`): GMV per seller is GMV ÷ sellers with orders, null with none, and needs
  the keys of both. Approved sellers and Sellers by access state read the counts of `sellers/admin/list`
  (`startSellerCounts`: both seller keys, no row leaves the panel's server). The four states leave out
  sellers who still wait for a first decision, so the bar says "sellers with a decision", not all
  accounts. A figure that does not follow the period says "Now".
- Deploy the API before the panel. With an older API the table says the change is not available.
- Catalogue and Customers (PR 4, `catalogue.tsx`, `customers.tsx`) read only their own `sections`; no
  API change. Catalogue: Active listings, Out of stock and Lapsed certificate (`catalog.product.view`)
  and Certificates expiring (`certification.seller-certificate.view`) are the catalogue numbers of
  Supply and health, one card each; they are counts of this moment, so each says "Now" and has no
  change. Under them Searches with no results, the dashboard's own card: a text stays a plain text
  node and the API keeps the minimum of ten searchers.
- Customers: Shopping funnel over Abandoned carts (`ordering.order.view`) beside Reviews
  (`reviews.settings.view`, a protected key: the Viewer role sees the first two only). With one of
  the keys the cards it opens fill the row.
- The Reviews card names its two changes, Average rating and Number of reviews, on the dashboard too.
  The rating's change is hundredths of a star and is written in stars ("−0.30 stars"); it was shown as
  a percentage before, which it is not.

### Finance and Marketing pages (analytics section, PR 5)

- Finance (`finance.tsx`) asks for `net-revenue` or `commission`, `payouts-on-hold` and
  `dispute-rate`. Cards: the dashboard's own `NetCard` (net revenue or commission), then Take rate,
  Payouts on hold, Dispute rate and the Net revenue breakdown. Marketing (`marketing.tsx`) asks for `discount-cost` and shows only `DiscountCostCard`;
  the marketing plan adds its cards, each with its own section name in `MARKETING_SECTIONS`.
- Net revenue, its states and the breakdown: "Net revenue and commission" above.
- Take rate is the share of GMV without GST of the counted orders. Its change is in points and has no
  good or bad colour. While net revenue has no amount it has none either.
- Payouts on hold is a count right now, so it says "Now". `KpiAllowed.disputes` (the dispute and the
  order key) opens the dispute rate. Finance draws no card, and no placeholder while loading, for a
  figure whose key is missing.

## The slim dashboard (analytics section, PR 7)

The home page answers two questions: how is the business doing, and what needs work now. It has seven
cards and Analytics highlights: GMV, Seller orders paid, Net revenue, Average order, Revenue analytics,
Needs action, Monthly target. **No card is added here again**: a new total goes to its Analytics page.
Everything the earlier headings place on the admin dashboard beside these is now on an Analytics page.

- Removed: the cards that moved to Analytics; the four lists of waiting work (applications, held
  prices, offers, restricted accounts), which are queues of the work queue; Recent orders; Quick
  actions. "Create a role" and "Invite an admin" are found by these names in the command palette. The
  daily report's Export is on Analytics > Sales only.
- `dashboardSections(keys)` (`src/dashboard/sections.ts`) is what the page asks of the KPI answer:
  `operations`, `finance`, `market-target` and the `highlight-*` names, each only with its keys. With
  none of them nothing is read and there is no period switch. Beside it `startAdminDashboard` reads only
  the work queue and, for the Sellers tile, the counts of the sellers list (the orders key and both
  seller keys).
- Analytics highlights (`src/dashboard/highlights.tsx`): the tile of a page opens with the key of its
  own figure, not of its page: `highlight` in `analytics/pages.ts` names the card whose rule it takes.
  A tile without a key is absent and the others fill the rows (`SPANS`); without tiles there is no card.
  The foot of a tile is a change (arrow and colour), a share in plain text, or "Now". Too little data
  is words, never a zero. One failed tile says so alone, with its own Try again.
- The Sellers tile says "Of N approved now" with the seller keys and never waits for that count; without
  it the foot is the change. The Marketing tile divides by the GMV of `finance`; without GMV it shows the
  change. The Delivery costs tile has no change while older deliveries of the period before may still be
  missing (`historyMissing`).
- Cards side by side share a flex row, so an absent card leaves no hole. The rows start at `xl`: at
  1024 px beside the open menu two cards were too narrow. The revenue chart fills the height beside
  Needs action (`LineAreaChart fill`: at least `CHART_HEIGHT`, never taller than its row by itself).
- With the orders key alone the highlights stand beside the one headline card. A role without any
  dashboard card sees the empty state, as before.
- Deploy the API of PR 1b before the panel: an older API refuses the `highlight-*` names (400), and the
  page would then show no figure and ask for a valid range.

Measured 24 Dec 2026 (Mojtaba's condition): PostgreSQL 16 with default settings on a 4-core container,
800 days, 500 sellers, 1,200,000 rows in `daily_category_sales`, 1,000,000 in `seller_orders`, 499,000 in
`delivery_costs`, 200,000 redemptions, 50,000 listings; the use case with its real permission reads, warm
cache, pool of 10. Median of the runs after the first:

| Read                                             | 30 days | 13 months (the longest range) |
| ------------------------------------------------ | ------- | ----------------------------- |
| The dashboard: 3 sections and 8 highlights       | 122 ms  | 624 to 696 ms                 |
| The dashboard before this change (every section) | 130 ms  | 961 ms                        |

The slowest highlight alone is `highlight-sales` (184 ms at 13 months). `categorySales` and
`paidSellerOrders` use the `(market_id, market_day, category_id)` and `(market_id, paid_day, seller_id)`
indexes, with no sequential scan: 150 ms for 592,500 rows and 133 ms for 493,750 rows, read cold; 9 and
11 ms for 30 days. All far below the 1.5 s limit of a section, so no index was added.

Left for later: the header of the revenue chart is cramped in a narrow card, such as at 768 px beside
the open menu (FE-20261224-dashboard-chart-header-narrow-card); a highlights card with one tile is
almost empty (FE-20261224-dashboard-highlights-single-tile).

## Drill-down (dashboards v2, phase 2)

A click on an admin dashboard figure opens the Orders list on the matching filter (the URL
filters of PR 1331). Every address is built by one pure helper, `ordersHref` in
`apps/admin/src/orders/orders-link.ts`: it writes only the names and values the list's own reader
takes (`status`, `fulfilment`, `paymentState`, `placed`, `from`/`to` as real yyyy-mm-dd days, from
the list's constants), drops any other value and a backwards range, and encodes with
`URLSearchParams`. No text from an answer and no id of a person reaches an address.

| Element                                                                                               | Opens                                                                                       |
| ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| GMV and Seller orders paid cards                                                                      | `/orders?from=<period from>&to=<period to>`                                                 |
| Orders by status: Delivered, Shipped, To ship (legend row and table row)                              | `/orders?fulfilment=<delivered\|shipped\|to-ship>&from=&to=`                                |
| Orders by status: Cancelled                                                                           | `/orders?status=cancelled&from=&to=`                                                        |
| Orders by status: card action "Orders"                                                                | `/orders?from=&to=`                                                                         |
| Revenue chart, GMV and Orders measures: a day (pointer column, Enter on the focused chart, table row) | `/orders?from=<day>&to=<day>`                                                               |
| Revenue chart action "View orders"                                                                    | `/orders?from=&to=`                                                                         |
| Work queue: Failed customer payments                                                                  | `/orders?status=cancelled`                                                                  |
| Delivery costs: "View report"                                                                         | `/analytics/delivery-costs?period=<preset>`, or `period=custom&from=&to=` (`analyticsHref`) |
| Delivery costs: Higher courier costs to check (above 0)                                               | `/delivery-costs?tab=cost-over-cap`                                                         |

How it is built: `ShareBar` (packages/ui) takes `href` and `linkLabel` per part; a linked legend
row is an `<a>` with the same grid, so the layout does not move. `LineAreaChart` takes `href` and
`linkLabel` per point: a transparent column per day is a link for a pointer (out of the tab order,
so a long range adds no tab stops), Enter on the focused chart follows the active day's link (the
live text says so; Enter with no day chosen first reads the last day), and in "View as table" each
day is a focusable link. The tooltip of a linked day shows "View orders ›". On touch the first tap
only shows the day; a second tap on it, or the tooltip's link, follows. A linked legend row is at
least 44 px high on a phone, and its value and share are its description for a screen reader; next
to links, the plain rows are no tab stops. Names: "View orders:
Delivered, placed 16 Nov - 22 Nov" and "View orders placed on 21 Nov". The names hold no count on
purpose: the KPI counts seller orders by their paid Market day, the list shows orders by their
placed day on the admin's clock, so the list is the closest match, not the same number
(FE-20261125-dashboard-drill-paid-day).

Contrast: the second measure of a chart (`compareAs="measure"`: Courier cost in the delivery cost report)
is drawn in `chart-cat-5`, 2.69:1 on white, below the 3:1 of WCAG 1.4.11. The line is dashed, named in
the legend, and "View as table" has the figures, so nothing depends on the colour alone
(FE-20261224-chart-cat-5-contrast).

Not linked (no matching list filter, so no link is invented):

- Orders by state rows: no delivery-state filter (FE-20261125-dashboard-drill-orders-by-state).
- Discount cost order count: no discounted or promotion filter
  (FE-20261125-dashboard-drill-discounted-orders).
- Orders by status Refunded part and the Refunded chart measure: no refund filter on the list, and
  the Refunds list reads no filter from the address (FE-20261125-dashboard-drill-refunded-orders).
- Sales by category: no category filter (FE-20261125-dashboard-drill-category).
- Failed customer payments opens every cancelled order, not only payment failures of the last 24
  hours (FE-20261125-dashboard-drill-failed-payments).
- Monthly target, shopping funnel, abandoned carts, zero-result searches, net revenue, average
  order: no list of their items exists; a zero-result text never goes into an address.
- Seller dashboard: the seller orders list reads no filter from the address (only `view=board`), so
  its cards and sales chart keep their plain links (FE-20261125-dashboard-drill-seller-orders).

## Seller accept flow admin queues (phase 5, PR 4, 2026-12-03)

Three admin queues, each a stage chip of the Orders list (`/orders?tab=...`; since Orders page phase 3
the old `/shipments?tab=awaiting-acceptance|pickup-waiting|attention` links redirect there, `attention`
being the `courier-problems` chip), all behind `ordering.order.view`, counted by ordering over the to-ship set for every
seller of the Market:

| Key                            | Level          | Signal   | Count, overdue and oldest                                                                                                                                                                                               |
| ------------------------------ | -------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ordering.awaiting-acceptance` | critical, live | deadline | Paid orders no seller answered yet (the seller task's rule). Overdue: the acceptance deadline is at or before now (the expiry job cancels them at its next run); oldest: the nearest deadline. Tab Awaiting acceptance. |
| `ordering.delivery-problems`   | critical, live | incident | Paid seller orders with `delivery_attention` set (no courier found, carrier state unknown, cancel not confirmed). Every one is overdue; the order keeps no time the problem started, so no oldest. Tab Needs attention. |
| `ordering.pickups-uncollected` | today          | age      | Ready pickups not collected, not cancelled (the seller task's rule). Overdue: ready for more than 48 hours. Tab Pickup waiting.                                                                                         |

The Shipments menu item (Sales) shows the sum of the three as its badge, read with the Inbox
badges from the same work-queue answer (`inbox-badges.ts`), critical when any is overdue.

Payouts, Disputes and Store credit (Accounting) show their own queue the same way, with no read of their own:
`commission-payouts.payouts-to-approve`, `commission-payouts.disputes-due` and `wallet.credit-requests` (accounting PR 0.3).

## Reviews moderation queues (reviews v2 phase 7, PR 2, 7 Dec 2026)

Three admin work-queue rows, all level `today`, key `reviews.moderation.queue` (platform admins
only; an acting-as session is refused), counts only (no text, buyer or seller):

| Key                | Counts                                                                                          | Overdue                                         | Opens                               |
| ------------------ | ----------------------------------------------------------------------------------------------- | ----------------------------------------------- | ----------------------------------- |
| `reviews.disputed` | Reviews hidden because the shop disputes an illness (`check_due_at` set); the two rows below leave them out. | Its own time to be checked by has passed. | `/reviews/moderation?view=held&reportReason=illness-disputed` |
| `reviews.held`     | Reviews in status `held` (the moderation list's Held tab).                                      | Held since before the age limit (48 h).         | `/reviews/moderation?view=held`     |
| `reviews.reported` | Reviews with at least one open report, once each (the Reported tab: published, held or hidden). | Its oldest open report is older than the limit. | `/reviews/moderation?view=reported` |

- The moderation page reads `?view=held|reported` (anything else opens All) and `?reportReason=<code>`.
- Growth (Mojtaba, DB): no new index. Held is a market-wide count on the (market, seller, status)
  index and the open-report count reads the market's report rows; both stay small because a held
  review or an open report is a short-lived state. Revisit with a partial index
  (`WHERE status = 'held'`, `WHERE status = 'open'`) if a Market ever keeps thousands waiting.

## "Get ready to sell" on the seller Home (seller sign-up PR 3.3, 2026-12-25)

Panel only (`apps/seller/src/dashboard/get-ready/`): no API change, no migration.

- **Who and when.** The Seller Owner (the two protected keys `identity.seller-role.edit` and
  `sellers.business-identity.edit`), until an Offer of the shop has been published once (a taken-down one counts). The Offer counts are read first
  and alone, so a shop that sells pays one read. When they cannot be read there is no card: nobody who may be
  selling is told to get ready.
- **Six steps, in this order:** two-step sign-in, opening hours (left out while the Market's store hours are
  off), first product, bank account, pickup address, stock. `steps.ts` holds the rules. A step whose read fails
  says so and the others stay as they are. A step that needs an earlier one has no button.
- **First product.** An own product brings a draft Offer along that cannot be sent before the product is
  approved, so only draft Offers beyond the draft products are called ready to send. Approving the product does not send the
  Offer: the step then goes back to "to do", and its text says so beforehand.
- **Notices.** While the card is open, the payout and stock-location notices do not show. They are back when the
  card is hidden and after the first product is live. Certificate and health notices never wait for it.
- **Hide and the address.** Both are the owner's choice in the `mp-get-ready` cookie, for one shop on one browser
  (FE-20261225-get-ready-choice-on-account). Hidden, the card is one line with its progress and Show. An approved
  seller has no page to change the address, so the card links to support.
- **Markets without approval.** FE-20261225-home-health-before-seller-file, before the first one opens.

## Seller map: Market settings and map files (seller map PR 1, 2026-12-25)

Architecture, keys and privacy rules: ADR-0074. No page and no endpoint yet; they follow in PRs 2 to 6.

- **Settings.** `sellerMap` of the Market file (`platform/market-config/seller-map-config.ts`): level words, region
  names, Coverage distances, and Mapbox off unless the Market says so.
- **Where a postcode lies.** `loadMarketMapFile` (`platform/market-config/market-map-file.ts`) reads
  `config/market-map/<MARKET>.json`: region, point and council per postcode. No entry = "not on the map".
- **Shapes for the page.** `/market-map/<MARKET>/outline.json` and one file per region, from the panel's own site.
  Load a neighbour's file when its `box` meets the view.
- **Second Market.** `test/fixtures/market-map/ZZ.json` and `test/fixtures/council-areas/ZZ`.

## Seller map: totals by level and an opened postcode (seller map PR 2, 2026-12-25)

- **HTTP.** `POST dashboard/admin/seller-map/totals` `{period, from, to, region, area, activityId}` and
  `POST dashboard/admin/seller-map/postcode` `{postcode, period, from, to, activityId, page}`. POST because a
  postcode never enters a URL; nothing changes, and the CSRF token is needed. Closed bodies: a refusal names the
  field, never what was typed. `period` is 30 days when absent. 404 `seller-map.not-available` in a Market without a map.
- **Who is where.** `sellers` gives standing and postcode, `reporting` orders and GMV per seller, and the sums are
  made here (`domain/seller-map-*.ts`), so one seller's place or sales leaves the API only with the key for it.
- **Sums.** `total` = `rows` + `notOnMap`. `withoutCircle` is a figure of its own, not a term.
  Opening a group never moves anyone: its total is its row one level up (tested with 5,000 sellers).
- **No council known** (a Market without a council file; Australia has its own since 2026-12-26): `settings.councilLabel` and `rowKind` are null and an
  area has no rows. Its total, circles and remainder are complete without them.
- **`selling`** says why Selling is null: `before-first-order`, `error` or `hidden`. Then show "Approved", never "Not selling".
- **Money.** `shown`, `merged` (in `otherAreas`) or `withheld`; never a zero in place of the last two. It is of
  every seller whatever the activity filter, suspended ones too, so the country's money is the GMV of the Sales page.
  Sales of a seller that is no longer on the map are in the country's remainder.
- **Postcodes** (needs `sellers.business-details.view`): of an area every postcode with a seller; above it only those
  outside every area. One with no seller left by the filter stays listed, for its money.
- **Opening a postcode** writes the audit row `sellers.seller-map.postcode-opened` for each page of 50, in the unit that reads
  the names. No row, no names.
- **Left for later.** "No product on sale" needs `catalog.product.view` as one more key, checked by `catalog`; null without it,
  never zero. A group's `name` is null when its area was not named: show the code.
- **Partial failure.** Orders or sales that fail or take over 3 s become `error`, and the counts stand. Without `sellers`: 503.
- **Speed.** 5,000 sellers with seven revisions each and a year of sales: about 0.2 s a level. No new index.

## Seller map: filters of the Sellers list (seller map PR 4, 2026-12-26)

"Open these 8 in Sellers" opens exactly 8, because the list takes its sellers from the same places
(`seller-map-places.ts`) and the same status rule (`mapStatusOf`) as the totals.

- **HTTP.** `POST dashboard/admin/seller-map/sellers/list` and `.../sellers/export`: the body of the Sellers list (view
  `all`) and a closed `map` `{status, reason, region, selection, postcode, period, from, to}`. `areaCode` is then the area of the
  seller's postcode, as on the map. `GET dashboard/admin/seller-map/filters` names the filters the viewer may use.
- **They are here** because Selling needs `reporting`. This module works out the ids; `sellers` reads, sorts, searches and
  pages within them (`mapSellerList`, `mapSellerExport`).
- **`status`**: `approved` holds the selling and the not selling ones; an empty `map` is every seller on the map.
  **`selection`**: `outside-areas` is the row `outside`, `not-on-map` the figure `withoutCircle`.
- **Keys.** Those of the page. `selling` and `not-selling` also `ordering.order.view`, a postcode also
  `sellers.business-details.view`: without it the whole request is 403, never a wider list. Orders that cannot be read are a 503.
- **Before the first order** nobody is listed as selling or not selling, and the answer says `before-first-order`.
- **A postcode** is in the body only. Each list answer and each file writes `sellers.seller-map.postcode-opened` with the
  number of sellers in it; no row, file or log line holds it.
- **Panel.** On the tab All sellers. A filter by map status, region, postcode or place lists only sellers on the map. A saved
  filter keeps all but the postcode. Links: `/sellers?map=selling&region=&area=&place=&period=&activity=`, `map=any` for every
  status (`mapFiltersFromAddress`); a postcode goes through `keepPostcode` (this tab's storage, taken once, one minute).
- **Accepted (security review):** a service area that holds a single postcode names the sellers of that postcode without the
  key of a postcode. The Sellers list shows each seller's area anyway.
- **For the map page (PR 5):** "Not on the map" links the figure `withoutCircle`, not the remainder `notOnMap`. Before it calls
  `keepPostcode`, a postcode that no list took must also be cleared when another panel page opens and at sign-out.
- **Not here:** a filter by council (`FE-20261226-sellers-list-council-filter`).

## Seller map: the page and the Activity view (seller map PR 5, 2026-12-26)

`apps/admin/src/seller-map/`, page `/analytics/seller-map`, both keys together (`sellers.seller.view`,
`identity.seller-access.view`). The token, the security policy and the release checks: `seller-map-mapbox.md`.

- **The level** changes only by a circle, a table row, the breadcrumb or the search. Each is a history entry, so Back goes up.
  Zoom and drag only join or split circles; the zoom stops at suburb size. Without a level in the address the page opens at the
  only region or area with sellers, else at the country (`level=country` says the country was chosen).
- **The address** holds level, period and activity. An opened postcode has a history entry with a random
  name that only this load of the page knows, never the postcode.
- **One view for all**: the plain map, Mapbox and the circles share one Web Mercator view (`geo.ts`). Circles are buttons over
  the picture; Mapbox is a still picture that follows (`interactive: false`). It fails or takes over 15 s: the plain map and a notice.
- **The page scrolls over the map**: one finger is the page's and two move the map; the wheel zooms only with Ctrl or Cmd held,
  or once the map has the focus.
- **The Mapbox token** comes from `GET dashboard/admin/seller-map/street-map` (`off` while the Market's `mapboxEnabled` is off), read by the
  proxy within 2 s, which writes the policy from it and hands it to the page. Off or not readable: the plain map.
- **While a new period or activity loads** the old figures are dimmed, and their links still open what they counted.
- **Why N are not selling** (`whyNotSelling` of the totals): the first that holds of no product on sale, paused by the store, approved under 14
  days ago, on sale without an order. `noProduct` and `noOrder` need `catalog.product.view` too, checked by
  `catalog`, null without it. A failed read is `status: error`, never zero. `reason` in the filter of the Sellers list
  (`why=` in the link, only with `not-selling`) opens exactly those sellers.
- **The postcode request** takes `postcode` or `sellerId`, so that a store is found by its name without its postcode reaching the
  browser first. A store without a postcode on the map: 400 `not-on-map`.
- **A service area without councils** shows its ten postcodes with the most sellers in the table's place, with the key of
  postcodes only. With councils (Australia since 2026-12-26) the council table takes its place.
- **Selling unknown** (no order yet, orders failed, no key): cards, legend and tables say Approved and Waiting, never Not selling.
- **A kept postcode** is dropped when any page but the Sellers list opens (sign-in pages too), when such a page
  comes back from the browser's memory, and at sign-out. After a minute no list takes it.

## Seller map: Sales, Coverage and Worth a look (seller map PR 6, 2026-12-26)

Same page, `?view=sales` or `?view=coverage`. No migration, no new permission key. A view whose keys are missing is not offered,
and the API refuses it.

| View or line                          | Keys on top of the two of the page                                          |
| ------------------------------------- | --------------------------------------------------------------------------- |
| Sales                                 | `commission-payouts.settlement.view`; by postcode also business details     |
| Coverage, and its line in Worth a look | `sellers.business-details.view` and `catalog.product.view`                 |
| The line of quiet sellers             | `ordering.order.view`; naming a postcode also business details              |
| The list of postcodes ("Show all")    | business details; distance needs the product key, sales the money key       |

- **Sales** is the GMV of the sellers of a place, not of its buyers, under the small-group rule of the totals. An amount that is
  merged or withheld is dotted and says so, never zero. It never follows the business activity: the page asks without it and
  the select is off, its choice kept for the other views. Inside an area the postcodes are painted (`areaPostcodes` of the
  totals: hatched when nothing was sold), above it the circles are. Four steps of a round width (`salesStep`: 1, 2 or 5 and zeros).
- **Coverage** (`POST dashboard/admin/seller-map/coverage`, body `region`, `area`, `activityId`) is for one service area, as of now, so
  the period switch is off and says why. Counted are approved sellers with an active product; a seller outside the area
  counts too. The distance is a straight line between the middles of two postcodes, one decimal, in the Market's unit
  (`coverage` of its map settings). Null: no such seller anywhere, which counts as `far`. Circles are drawn while at most 12
  postcodes have a seller, else only the dots.
- **The list of postcodes** (`/analytics/seller-map/postcodes`, `POST .../postcodes/list` and `.../postcodes/export`) is a super list
  asked by POST (`postBody` of the kit's `PagedListConfig`): neither the search nor a ticked postcode is in a URL, and the search is in no
  saved filter (`search.saved: false`). A view, filter or sort by a figure the admin may not see is refused, since the order would
  tell it. The file holds postcode, council and distance only: no sales and no store name. A list sorted by sales is written in
  postcode order, so the file does not tell the ranking; one of the view "With sales" does tell which postcodes sold (accepted by
  the security review). It has no audit row: it names no seller and no amount.
- **Worth a look** (`worth.ts`) is worked out in the panel from what the API already answered, by fixed rules, never by a model:
  the place with the most approved sellers without an order (three at least, not for a single day), the postcodes with nobody within the far
  distance, and the sellers who wait for approval. At most these three; no line, no card.
- **The council** column and filter of the tables show where the Market has a council file.
- **Not checked yet:** the Coverage colours over the real street map; the owner's word on them is needed before the merge.

## The missing Needs action rows (dashboard added cards, PR 1, 2026-12-25)

Eight queues that waited on an admin and were not in the work queue (owner's word: the dashboard
stays as it is, useful items are only added). No migration, no new permission key; every list
already existed. The Work queue menu badge counts them too.

| Key                                     | Level        | Key needed                                 | Count, overdue and oldest                                                                                          | Link                                    |
| --------------------------------------- | ------------ | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ | --------------------------------------- |
| `commission-payouts.payouts-to-approve` | today        | `commission-payouts.payout.view`           | Payouts in `awaiting-approval`. Overdue: planned more than 48 hours ago.                                           | `/payouts?status=awaiting-approval`     |
| `wallet.credit-requests`                | today        | `wallet.credit.view`                       | Pending credit requests not past their expiry. Overdue: asked for more than 48 hours ago.                          | `/wallet/credit-requests`               |
| `ordering.cost-over-cap`                | today        | `ordering.order.view`                      | The delivery costs card's count of courier costs over the cap. No clock: never overdue, no oldest.                 | `/orders?tab=cost-over-cap`             |
| `catalog.offer-changes`                 | today        | `catalog.product.view`                     | Pending edits of live Offers. Overdue: submitted more than 48 hours ago.                                           | `/offer-reviews?tab=edits`              |
| `catalog.offer-post-reviews`            | review       | `catalog.product.view`                     | Open checks after publication. Overdue: open for more than 7 days.                                                 | `/offer-reviews?tab=after`              |
| `catalog.diet-reviews`                  | review       | `catalog.product.view`                     | Open diet reviews. Overdue: open for more than 7 days.                                                             | `/diet-reviews`                         |
| `customers.deletion-requests`           | review       | `customers.account-deletion-requests.view` | Pending account deletions. Oldest: the nearest scheduled date; overdue once it passed (the hourly job runs them).  | `/customers/deletion-requests`          |
| `system-requests.to-review`             | review, live | `system-requests.request.view`             | The open requests this admin may review, never their own. Oldest: the nearest review date; overdue once it passed. | `/system-requests?view=needs-my-review` |

- `system-requests.to-review` is a number per admin, so it is `live`: the shared cache must never
  hold it. Its overdue part uses the same filter as its count. The page's own Overdue view counts
  everybody's requests and would be larger than the count.
- The three catalog counts and the payouts count read existing indexes on (market_id, status or
  state, time); wallet and customers read partial indexes on their pending rows.
- System requests answers an error, never a lower number, when a review key cannot be checked.
- `ordering.cost-over-cap` counts seller deliveries; its list shows the orders that hold them.
- A deletion or review date is normally days away, so those two rows stay neutral until the last
  48 hours (`calmBeyondMinutes` in the panel). The other deadline rows are unchanged.
- wallet, customers and system-requests have a `*WorkQueueFacade` of their own since this PR.

## Today so far and Orders in progress: the read (dashboard v3 PR 2, 2026-12-26)

`GET /dashboard/admin/now`, beside `/dashboard/admin/kpis`, which is unchanged. The cards: "The added cards in the panel" below.

- **Three parts, each null without its key.** `todaySales` (`commission-payouts.settlement.view`), `todayOrders`
  and `ordersInProgress` (both `ordering.order.view`). The owner checks the same key again. A platform admin acting as
  themselves only. No key of its own (`own-resources`), as the work queue.
- **It does not follow the period.** `window` says what is compared: `day` up to `until`, with `comparedDay` (the same
  weekday last week) up to `comparedUntil`. Show the times on `window.timezone` (the
  Market's), not on the admin's own zone. The rules are in docs/modules/reporting/notes.md, "Today so far".
- **A failure is `status: error`, never 0.** Each part has 1.5 s of its own. A slow read goes on and later loads join it, so they
  do not send its queries again. A failure is not kept.
- **Kept 60 s** per Market, permission set and part (`WorkQueueCache`, one per part, per API process). The two parts about today also carry
  the Market's day, so yesterday's figure is not shown after midnight. The panel shows `until` and `countedAt`, not the time of the
  request. `Cache-Control: no-store`.
- **Time.** 25 to 40 ms for the three uncached on 1M seller orders (local container, 26 December 2026).

## Money to sellers and Next 7 days: `GET dashboard/admin/ahead` (dashboard plan PR 3, 2026-12-25)

The two cards: "The added cards in the panel" below. The existing cards and reads are untouched, and this one takes no `period`.

- **`moneyToSellers`** (key `commission-payouts.payout.view`), from `commissionPayouts.moneyToSellers`, in the Market
  currency only: `onItsWay` (the Payouts list's Sending view, `PAYOUT_VIEW_STATES.sending`), `paid` (became paid in the
  7 × 24 hours before now) and `nextRun`: the earliest payout slot of any shop, its Market day and the shops with a slot
  on the rest of that day. A shop counts even when it will have nothing to be paid; the amount is not known before the
  run, so none is sent. `next_slot_at` also holds the hourly retries of a shop that is held back (payouts paused,
  account not ready, a payout still open): those are no payout run and such a shop is not counted (`nextPayoutRun`). A
  shop whose slot was worked out less than an hour before it (a new shop, changed terms, a hold that just ended) looks
  the same and is missing until its run. Null when no slot is known. Payouts that wait for approval or are on hold are queues.
- **`nextDays`**: from now to the end of the seventh Market day, today included. Each owner is asked only behind its key:
  `marketing.campaignsAhead` (`marketing.campaign.view`), `promotions.promotionsAhead` (`promotions.promotion.view`),
  `certification.certificatesEnding` (`certification.seller-certificate.view`, one row a Market day with a count).
- **An end at midnight belongs to the day before**: `at` is the true instant, `day` the Market day to show. A start or a
  send exactly at the end of the window is out, an end there is in (`platform/work-queue/coming-up.ts`).
- **Seven rows and `more`.** Each owner answers its first seven and its total, so the merged seven are the right ones.
- **Failures.** One owner that fails or is late (1.5 s) sets `incomplete` and the rest stands: the panel says that some
  could not be loaded. All of them failing is `status: error`. A section with no key is null.
- **No cache.** The page asks once when it opens. Measured on 250,000 payouts, 5,000 shops, 6,000 campaigns and emails,
  120,000 promotions and 30,000 certificates: every query under 10 ms but `paid`, 76 ms, which reads every paid payout
  of the Market (`FE-20261225-paid-payouts-index`).
- **No personal data.** No person, seller, bank detail or coupon code; names are those the admins gave a campaign or
  promotion. Coupons given to one customer are left out for that reason.
- **Emails and notifications** are listed only while their channel is `live` in the Market, and never while they wait for a
  second person (`FE-20261225-campaign-emails-to-approve-queue`).

## The added cards in the panel (dashboard v3 PR 4, 2026-12-26)

`apps/admin/src/dashboard/added-cards.tsx`, below the last row of the dashboard. Nothing above them changed.

- **Order.** Today so far, Orders in progress and Money to sellers in one row from `xl`, then Next 7 days over the full
  width. On a phone one under another in the same order.
- **They do not follow the period switch**, so they stand outside it. Days and times are on the Market's clock.
- **Two reads of their own** (`dashboard/admin/now`, `dashboard/admin/ahead`), each asked only with a key that opens one of its
  cards and each behind its own Suspense, so the older cards do not wait. A session with none of the older cards still gets these.
- **Failures stay in place**: a whole card says so with Try again; one part of Today so far, or one owner of Next 7 days, says so
  beside the rest. "Nothing starts, ends or goes out" is never shown for an answer that is incomplete.
- **No percentage** gives its reason: too early (under 5 orders on a side) or last week too small.
- **The stages overlap**: a ready pickup is in Ready and in Ready for pickup, so Ready says "For the courier or pickup" and
  no total is shown.
- **Links.** One promotion's page needs `promotions.promotion.manage`; with the view key alone the row opens the list. A kind
  of coming item the panel does not know is counted in "more".
- **Certificates that expire** open Analytics > Catalogue: the Certificates list holds only what waits for a decision
  (`FE-20261226-certificates-ending-list`).
- **Left for later:** `FE-20261226-net-sales-in-analytics`, `FE-20261226-system-requests-count-abort`,
  `FE-20261226-work-queue-cost-over-cap-limit`, `FE-20261226-work-queue-due-soon-order`.

## Result of the guest sign-up form (guest sign-up PR 3.1b, 2026-12-26)

The section `guestSignUps` (`?sections=guest-sign-ups`, keys `ordering.order.view` and `storefront.popup.read`) is read only
by name: Analytics > Customers shows it, the dashboard does not. It covers its own 12 weeks, whatever the period. What it
counts and hides is in `docs/modules/reporting/notes.md`, "The result card".

## The section `seller-sign-ups` (seller sign-up PR 4.2, 2026-12-26)

`GET dashboard/admin/kpis?sections=seller-sign-ups` answers `sellerSignUps`, read only when named, so the dashboard itself does
not pay for it. Null without `sellers.seller.view` or `identity.seller-access.view`. Definitions: docs/modules/reporting/notes.md,
"The seller sign-up funnel".

## The queue of money differences (accounting 1.4, 2026-12-27)

`commission-payouts.money-differences` (level today, key `commission-payouts.money-check.view`) counts the open differences
of the nightly money checks. The admin menu shows the same number beside Money checks.
