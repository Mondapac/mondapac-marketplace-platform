# ordering: implementation notes

Short notes on behaviour that the brief and the design do not hold. The approved scope is in `brief.md`,
the domain design in `docs/design/domain/ordering.md`.

## The seller's tax registration on a seller order (tax section PR 0.4, ADR-0073 decision 2, 2026-12-25)

`seller_orders.seller_registered` and `registration_period_id` hold what `tax` answered at placement:
both null means unknown (no period, or an order older than the columns), never "not registered". They
are written by the insert only. Checkout asks `tax` twice for the same lines, deliveries included, and
places no order when anything but the amounts differs. How the tax follows the registration:
docs/modules/tax/notes.md.

## Checkout by the store's own hours (ADR-0064; seller panel upgrade PR 1.2, 2026-12-24)

- **Switch.** The setting `order-acceptance-store-hours` of the Market, off by default, on the admin
  page Order acceptance (PR 1.7). Ordering reads it as `AcceptanceRules.storeHoursEnabled`. Off: nothing here runs, no
  schedule is read, and checkout and the delivery options answer as before. Do not turn it on before
  every API and worker node runs PR 1.3 (next section).
- **When it is judged.** Once, when the buyer places the order (`placeOrder`). A pause or a closing that
  begins before the payment arrives does not undo the order; it only moves its deadlines (next section).
- **What each method needs** (`domain/store-hours.ts`):

  | Method            | Rule                                                                                                                                                              |
  | ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | Instant, Same day | The store is open now.                                                                                                                                            |
  | Scheduled         | The window starts after the acceptance time in open minutes (plus the extra minutes of a busy store), and lies whole inside one stretch of the store's open time. |
  | Pickup            | The next opening is at most `pickupDaysAheadMax` local days ahead and, under Manual acceptance, an acceptance deadline exists.                                    |

- **A store without hours of its own** follows the Market's week, and checkout judges it exactly as if
  that week were its own (ADR-0069): no window outside it, and `collectFrom` for a pickup. A test compares
  both kinds of store, with Manual and Automatic acceptance. Its deadlines are another matter (next section).
- **Busy** adds its minutes to the frozen preparation time of Instant, Same day and Pickup orders, up to
  2880, and closes nothing.
- **No guess.** A failed read or one `unreadable` schedule answers `ordering.check-unavailable` for the
  whole cart. A seller without an approved file takes no order (`ordering.delivery-method-unavailable`).
- **Delivery options.** `POST orders/delivery-quotes` gives each seller two more fields. `scheduledOpenTimes`
  lists the stretches a window may use (null: no limit); the site offers only windows inside them.
  `collectFrom` is an estimate of when a pickup can be collected (null: nothing to say). A closed Pickup
  has the reason `outside-business-hours`, like the fast methods.
- **Pickup days ahead.** `pickupDaysAheadMax` is at least 7, so that a Market week with one day keeps
  its pickup as today. It is the admin setting `store-hours-pickup-days-ahead` (PR 1.7), read only while
  the switch is on; unreadable, checkout answers `ordering.check-unavailable`.
- **One read.** The port `StoreSchedules` asks `SellersFacade.storeSchedulesOf` once for the whole cart.
- **Deploy order.** Any: the site reads a missing `scheduledOpenTimes` as no limit, and the switch is off.
- **What the buyer reads.** The site shows each store's hours and `collectFrom`, and says what to do when a store
  offers no method (PR 1.6; `docs/modules/storefront/storefront.md`, "Store hours for the buyer").
- **Later.** Choosing a pickup time is FE-20261224-pickup-time-choice.

## Deadlines by the store's own hours (ADR-0064 decisions 5 to 8; seller panel upgrade PR 1.3, 2026-12-24)

Behind the same switch. Off: no schedule is read, both new columns stay NULL and every deadline is the one
of before. `application/store-deadlines-flow.ts` holds the reads, `domain/store-hours.ts` the rules.

- **Worked out once and stored.** No deadline moves when the store later changes its hours or status, or
  the switch.

  | Deadline                                    | Stored at                                     | Rule while the switch is on                                                                                                     |
  | ------------------------------------------- | --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
  | Accept by, and its target                   | payment                                       | Instant and Same day: clock minutes, as before, no schedule read. Scheduled and Pickup: the store's open minutes, 60 days at most. |
  | Ready (`seller_orders.ready_deadline_at`)   | the acceptance (payment, where Automatic)     | The later of the Market's grace after the ready promise and the end of the store's next working day.                            |
  | Collect (`seller_orders.collect_deadline_at`) | the ready mark of a pickup                  | The later of the Market's grace after the ready mark and the end of the store's next working day.                               |

- **NULL in a new column** means the step was taken while the switch was off: the jobs and pages work the
  deadline out from the Market's grace at each read, as before. `cancel-unready-orders` and
  `cancel-uncollected-pickups` read both kinds of rows.
- **A store without hours of its own** keeps the deadlines of today, except where its own special day,
  closed days or pause touches the time. A test compares both sides of the switch.
- **The next working day** is the first local date after the start on which the store opens, up to the end
  of the last period that starts on it. The busy minutes are already in the frozen preparation time.
- **Payment never refuses an order because the store closed.** Before any stock or money moves:
  - hours that cannot be read: `ordering.try-again`, at every try, as for an unreadable zone;
  - a store that gives no deadline within 60 days: the first two tries ask again; the third
    (`NO_DEADLINE_ATTEMPTS`, below the 12 of payments) voids the hold, gives the stock back (also stock an
    earlier try committed) and cancels the order with the reason `stock-unavailable`;
  - the same, but the money is already taken (`AuthorisedPayment.captured`): the order goes on with the
    Market's week and a warning `ordering.confirm-payment.no-acceptance-deadline` in the log;
  - a seller without an approved file: the Market's week, as before.
- **Accept and Ready can answer `access.unavailable` (503).** Nothing is written and the seller tries again.
  This also holds with the switch off when the Market's acceptance rules cannot be read, because the
  switch is one of them. Ready reads them for a pickup only.
- **The ring for waiting orders** (`seller-view-waiting-orders`) repeats scheduled and pickup orders while
  the store itself is open.
- **The orders a seller confirms before closing for days** (`ownOpenOrdersBetween`, PR 1.1b) go by the
  stored deadlines too, and by the store's hours for those not stored yet.
- **Deploy order.** Migrations first, then API and worker in any order: the switch is off. Turn it on only
  when every API and worker node runs this release. Before a rollback turn it off and let the stored
  deadlines pass: an older worker does not read them and cancels by the Market's grace.
- **A worker that dies halfway.** The hold may be voided and the order still `pending_payment`, with stock an
  earlier try committed. The next try finds the intent cancelled, counts that as the void, and gives the
  committed stock back before it cancels the order. The order is cancelled only once the stock is back;
  until then the step answers retry, also while another unit holds the reservation. A refused capture is
  voided before any stock returns: a capture that did pass refuses the void, and the order stays open.
- **A seller who cannot answer keeps the order** (`application/cancel-hold-flow.ts`). Accept answers 503
  while the Market's acceptance rules, or the store's hours with the switch on, cannot be read. For those
  orders `expire-unanswered-orders` cancels nothing and keeps the deadline at least 30 minutes ahead
  (`FRESH_ANSWER_MINUTES`), moved in steps of 5, so the seller has at least about 25 to 30 minutes after
  the fault. `cancel-unready-orders` holds a pickup the same way, because Ready reads the store's hours
  too; while the rules cannot be read that is only a pickup with a stored deadline
  (FE-20261225-pickup-ready-hold-without-deadline). Only a stored deadline moves, and only forward. Other stores and orders expire as before.
- **The hold is told.** `ordering.automatic-cancels-held.v1` gives the admins the urgent notice
  `admin.cancels-held`, once a UTC day per store, or once per Market when the rules are the cause. The
  log says `ordering.acceptance-expiry.unreadable` and `ordering.ready-deadline.unreadable` at each run.
- **Later.** FE-20261224-no-deadline-cancel-reason.

## What a buyer saved this year (marketing plan PR 3.9, 25 Dec 2026)

`GET orders/savings` (`ordering.view-own-savings`, rule `own-resources`) sums the discounts frozen on the
customer's paid orders since 1 January in the Market's time zone, plus the promo store credit from the wallet's
facade. The rule per line is `domain/own-savings.ts`; the reads are `PrismaOwnSavingsReader`, all through the
existing indexes by account, order and seller order. The page and the reasons: docs/modules/promotions/notes.md,
"Savings and activity".

## Commission rewards at checkout (marketing plan PR 3.6, ADR-0067, 2026-12-25)

The discount quote is capped by the commission left after the shops' commission rewards. Once the order is
stored and its discounts are redeemed, checkout holds what that quote counted, line by line, and never more.
A hold that is refused, short or slow (1 s for a lock) is a warning in the log and nothing else: the buyer
pays the same and the seller the full commission. `settle-stale-redemptions` has a third pass that settles
the rewards of orders that were cancelled without their event.

## First orders of a list of accounts (guest sign-up PR 1.2, 2026-12-25)

`OrderingReportingFacade.firstOrdersPaidBefore` (use case `ordering.first-orders-paid-before`, rule `system`): of at most
1,000 account ids, which have a paid order before a moment. It answers the ids back and nothing about the orders. Only
reporting's guest sign-up roll-up may call it (`test/contracts/guest-sign-up-handoff.contract.spec.ts`).

## Orders in progress for the dashboard (dashboard v3 PR 2, 2026-12-26)

`ordersInProgress` of the work-queue facade: orders at awaiting-acceptance, to-prepare, ready, pickup-waiting and shipped,
each the number on that chip of the Orders list. The chip and the count share one part condition
(`IN_PROGRESS_PARTS` in `fulfilment-stage-where.ts`), and `ordering-order-stage-list.db-spec.ts` compares them.

- It reads the distinct orders of `seller_orders`, not `countStages`, which counts every chip and every order. An order with parts at two stages is
  counted at both, so the five do not add up.
- Two partial indexes hold only open work: `seller_orders_market_id_open_to_ship_idx` (paid, to ship, not cancelled, not refunded
  in full) and `seller_orders_market_id_shipped_idx` (paid, on its way). On 1M seller orders, awaiting-acceptance and shipped read 19,000
  and 34,000 pages without them; `ready` would as well once delivered parts carry `ready_at`. With them the five take about 30 ms,
  one after another on one connection. One order id per open order goes to the API: measure again past about 50,000 shipped orders.
- Release note: a CONCURRENTLY build that fails leaves an INVALID index and the migration marked failed. Recover with
  `DROP INDEX CONCURRENTLY IF EXISTS "ordering"."<the index>";`, mark the migration rolled back
  (`prisma migrate resolve --rolled-back <the migration>`) and deploy again. The migrations are
  `20261225186770_ordering_seller_orders_open_to_ship_index` and `20261225186780_ordering_seller_orders_shipped_index`.

## The tax on the commission (27 Dec 2026, tax section PR 3.4)

- Checkout freezes `TaxAnswer.commission` on the order (`commission_tax_rate_bps`, `commission_tax_method`), or leaves both null: such an order
  never gets a tax on its commission later. The two tax calls of a checkout must agree on it, or no order opens.
- The ledger facts of a paid seller order carry it (`commissionTax`). Nothing else reads it. Rule and reason: ADR-0073, note on PR 3.4.

## The tax of a discounted line (26 Dec 2026)

- A goods line is taxed on its price less the **seller's** share of the discount. The share Mondapac pays lowers it only where the Market's
  rule in force says `reduces`; the adviser's answer is `does-not-reduce`. Checkout reads the rule (`platform-discount-tax`, Settings > Rules, ADR-0076) through `PlatformDiscountTaxRule`, refuses
  (`ordering.check-unavailable`) when it cannot, and freezes it on the order (`platform_discount_tax`; null without such a discount). The buyer still pays the price less the whole discount. Rule and reason: ADR-0073, addendum of 2026-12-26.
- A delivery is still taxed on what the buyer pays for it, also when Mondapac gives the discount: the adviser has not answered that yet.
- Everything after checkout reads the frozen tax, so the summary, documents, lists, exports and refunds follow by themselves.
  A full refund gives back all of the frozen tax ($3.00 of the $25.00 refunded in the adviser's example).
- Checkout refuses (`ordering.check-unavailable`) when the tax inside a line's price would be above what the buyer pays for it: a refund
  could not hold it. The start of the app refuses a Market file whose `lineDiscountCapBps` leaves less of a price than the tax inside it
  at the file's highest rate. Rates set in the panel are not part of that check; there checkout's refusal holds.
- A part refund never holds more tax than money: where a unit of a few cents would, the tax moves on to the next units
  (`unitShares` in `tax`, which gets what the buyer paid for the line). All parts together still give back exactly the frozen tax.
- For reporting, each line of the sale and refund facts says how much of the discount Mondapac paid (`platformDiscount`), 0 when the order's rule is `reduces`.

## Order labels for modules that store ids only (accounting PR 0.2, 2026-12-26)

`ORDERING_ORDER_LABELS_FACADE` answers two questions of an admin page outside ordering: the references of up to 500
orders and 500 seller orders (`orderLabels`), and the order of a typed reference (`orderOfReference`, null when the Market
has none; a seller part must exist on the order). Key `ordering.order.view`, platform admins only, the caller's Market
only. The first user is commission-payouts, which gets it late-bound because ordering imports that module. The typed text
is never logged.

## The first paid order of a seller (lawyer's answer 8, 2026-12-30)

`firstPaidOrders` of the facade answers the system actor when the first paid seller order that was not cancelled was paid, at most 100 sellers
a call. One instant a seller: no order, customer or amount. Sellers counts the days without a payout account from it.
