# As built: admin Shipments list (Sales > Shipments, 2026-11-15)

`GET /ordering/admin/shipments` behind `ordering.order.view` (the carrier, tracking and fleet
already show on the admin order page). One row per seller order of a paid order. A super list
(CLAUDE.md rule 14); saved filters and CSV/XLSX export follow on the shared super list kit.

- **Source:** `ordering.seller_orders` only. `paid_at` (the order's confirmation time) is copied
  onto each seller order by the unit that confirms the order (`PrismaOrderRepository.save`, and
  `insert` for an order stored already confirmed), and backfilled by migration
  `20261115230000_ordering_seller_orders_paid_at`. The list filters and sorts on it over the
  partial index `seller_orders_market_id_paid_at_id_idx` (paid rows only). Only a customer
  search joins `orders` (for the account id).
- **Stages (tabs):** `awaiting-acceptance` (paid, the seller has neither accepted nor rejected
  it), `to-prepare` (accepted, not ready), `ready`, `shipped`, `delivered`, `cancelled`
  (cancelled before shipping: `cancelled_at` set; `cancelKind` says who: admin, seller-rejected,
  customer, or the platform at a deadline: expired, not-ready, uncollected) and `refunded`: not
  cancelled, but refunded in full before shipping (Mark unavailable of every line). A
  cancellation wins over everything still to ship (a cancelled pickup can be ready), then a full
  refund. `refunded_in_full` is kept by the refund unit in the same statement that raises
  `refunded_amount` to the total, and cleared when a refund fails; a CHECK holds it equal to
  `total_amount > 0 AND refunded_amount = total_amount`. The to-ship tabs read the partial index
  `seller_orders_market_id_to_ship_paid_at_idx`.
- **Admin queues (seller accept flow phase 5, 2026-12-03, owner decision: tabs in Shipments):**
  Needs attention is the "no courier found" queue; Awaiting acceptance opens soonest deadline
  first (sort `accept-by`, nulls last; the panel switches to it on that tab and back after) and
  the Stage cell shows "Accept by" or "Deadline passed"; Cancelled shows who cancelled it and the
  seller's reason of a reject, with the filter `cancelKind`. Row fields `acceptedAt`, `acceptBy`,
  `cancelledAt`, `cancelKind`, `rejectReason`; picker columns `accept-by` and `cancelled` (export
  `acceptBy`: Accept by, Accepted; `cancellation`: Cancelled, Cancelled by, Reject reason).
  Pickup waiting (PR 2) is the ready pickups, `stage=ready&deliveryMethod=pickup` (not a stage
  of its own; counted as `pickupWaiting`, part of Ready), opening oldest ready mark first (sort
  `ready`, nulls last). Each ready pickup that the automatic cancel applies to (paid after the
  deploy, refunds on) carries `collectBy` = `readyAt` + the Market's `readyGraceHours`
  (`collectDeadlineOf`, the same rule as the job `ordering.cancel-uncollected-pickups`); the
  rule is read once per page and only when the page has such a row, and when it cannot be read
  the field is null and the page still answers. The Stage cell shows "Cancels if not collected
  by" or "Collection time passed"; picker and export column `collect-by` (export `collectBy`:
  Collect by). Pickups cancelled this way show on Cancelled with `cancelKind=uncollected`.
- **Counts:** a group-by of the paid rows (fulfilment, attention) and one count per to-ship stage
  (awaiting acceptance, to prepare, ready, ready pickups, cancelled, refunded) within the small
  to-ship set. A filter that is only a tab takes its total from the counts; only a narrower filter
  is counted again. The cancelled and refunded counts read the plain to-ship index; a partial index on the
  cancelled rows waits for their volume (FE-20261203-shipments-cancelled-index).
- **Paging (List paging setting):** page numbers with a total (`page`, `pageSize`, `sort`,
  `direction`; page x pageSize up to 1,000,000, else `too-deep`), or Previous/Next with `limit`
  and `cursor` (`<paid-at ms>.<seller order id>`, newest payment first, no total), which also
  reaches rows past 1,000,000. The two modes do not mix (`with-cursor`).
- **Search:** `q` is an exact seller order id, order id or tracking reference (the seller's own
  tracking rule, spaces allowed); `search` (2 to 80 characters) is resolved to customers and
  stores by their owning modules first and fails closed (`ordering.search-unavailable`).
- **Money:** `shipping` is what the buyer paid for delivery, tax included (the fee plus its tax
  where the price excluded it); `total` and `refunded` as stored.
- **Carrier progress (2026-11-16):** after the read unit closes, beside the store and customer
  names, ONE call per page to shipping's `carrierProgressOf` with the page's distinct seller order
  ids (port `CarrierProgressReader`, adapter `FacadeCarrierProgressReader`, logged through
  `settled()` as lookup `carrier-progress` with no ids). Row field `carrierProgress`:
  `{ progress, carrierStatus, updatedAt, proofOfDelivery, fleet } | null`, where `fleet` is the
  fleet that holds the booking (it may differ from the row's quoted `fleet`), `carrierStatus` is
  the carrier's raw code of a safe shape only (else null), and `updatedAt` is when the platform
  recorded the last change ("Carrier update received"), not the carrier's event time. It is never
  the carrier reference or the tracking link, and never touches `carrier` (the carrier the seller
  named). Page flag `carrierProgressAvailable`: false when the admin lacks
  `shipping.carrier-delivery.view` (shipping answers `access.denied`) or the lookup failed; then
  every `carrierProgress` is null and the column shows "Not available". With the flag true, null
  means no carrier booking (a pickup, a seller-shipped order, not booked yet) and shows "—". The
  lookup never fails the list. Only ids the page asked about are shown. The export writes it as
  the picker column `carrierProgress`: "Carrier progress", "Carrier status", "Carrier updated"
  (in the export's zone); all three are empty when the row's `carrierProgress` is null (no booking,
  or not available to this admin).
- **Not here:** filtering or sorting by carrier progress (it would need a mirror column on
  `seller_orders`, never a join into `shipping`), and any admin action on a shipment (row actions
  are `view-order` and `copy-tracking-reference`).
- **Export (2026-11-16):** `GET ordering/admin/shipments/export`, the same rule, with the list's
  own filter keys (no paging or sort keys), `format` (`csv` default, `xlsx`), `columns` (the
  column picker's keys in the order shown; the fixed ones are always first; absent = every
  column), `ids` (the selected rows: seller order ids; at most 200, `batch.too-large` past it) and `zone`
  (IANA; default the Market's zone). At most 10,000 rows, else 413 `batch.too-large` with
  `details.total`. It reads through the list flow a page of 100 at a time (shared code:
  `application/sales-list-export.ts`, columns in `sales-list-export-columns.ts`), so customer name
  and email are filled only with `identity.customer-account.view`. Money is two columns (plain
  decimal in major units, then the currency); times are ISO 8601 with the zone's offset; codes
  are the API's codes. A name `search` is resolved once per file, and one that matched too many
  parties is refused (`search` `too-broad`) rather than giving a short file; the tab counts are not
  read on the streamed pages; a failed customer lookup fails the file (a store name stays advisory:
  the Seller ID is there). File: `shipments-<day>.csv|xlsx`.
- **Grouped views (2026-12-03, frontend only):** the ten tabs are shown in four groups, display only
  (`apps/admin/src/sales/shipments/shipments-groups.ts`): Needs action (Awaiting acceptance, Pickup
  waiting, Courier problems), In progress (To prepare, Ready, Shipped), Closed (Delivered,
  Cancelled, Refunded) and All. Tab ids, `?tab=` links, saved filters, the API and the export are
  unchanged; the chip "Needs attention" is now "Courier problems". A group opens the stage last
  used in it (this browser, per Market and account), else its first stage with rows. With no link
  the page opens on Needs action (All when its three queues are empty); the first load asks for
  All, whose counts decide, and its rows are never shown. Group numbers are client-side sums, so
  they need not add up to All (Pickup waiting is inside Ready). Saved filters sit in a
  "Saved filters" menu; with one open no group is active. Deferred (FE-20261203-shipments-pipeline-cards, list-view-groups, saved-filters-menu-all-lists, shipments-all-of-group-chip).
- **Orders page takes the groups (2026-12-04, Fulfilment phase 3, PR 1 of 3):** the admin Orders
  list (`apps/admin/src/orders`) shows the same groups bar over ALL orders, from the phase 2
  `GET ordering/admin/orders` (`stage`, `stages`, `parts`): Needs action (Awaiting acceptance,
  Pickup waiting, Courier problems, Cost over cap), In progress (Awaiting payment, To prepare, Ready,
  Shipped), Closed (Delivered, Cancelled, Refunded) and All. The numbers are ORDERS from the API's
  `stages` (an order is in every chip one of its parts matches, so a small note says so). The page
  opens on Needs action, or All when it is empty; a group opens the chip last used in it
  (`orders-last-tabs`). Queue chips open soonest-deadline first (`accept-by`, `ready` sorts).
  Filters add the Shipments part filters (delivery method, delivery problem, cancelled by, part
  paid, part shipped); `?sellerId=` is a removable chip; `?tab=<chip>` links open a chip. The old
  `?status=` words keep working: `pending-payment` opens Awaiting payment, `cancelled` opens the
  Cancelled chip, `confirmed` (Paid) stays a removable status chip on All. Saved filters moved to
  the "Saved filters" menu; the saved document (`admin.ordering.orders`) accepts the chips, the new
  part filters and the two queue sorts, and still opens older status words. Export has two items:
  one row per order (the list's columns) and one row per seller part (only after "Select all
  matching": the Shipments file, its own columns). Deferred (FE-20261204-orders-seller-picker-filter,
  orders-parts-export-ticked, orders-customer-tab-stage-counts).

## Orders page phase 3, PR 2 and 3 (2026-12-04)

- Rows: Items (two photos with zoom, "+N more"), Sellers ("Store: state" badges; delivery problems
  never hidden), Progress (`OrderStepDots`), Next deadline, Next step. Defaults: Items, Customer,
  Sellers, Progress, Next deadline, Total.
- Menu: a Fulfilment group (map-pin icon, `alwaysGroup`) under Sales holds Shipments; Pickups and
  Delivery costs join in phase 5. The Orders item carries the Needs action count (`stages['needs-action']`
  of `ordering/admin/orders?stage=needs-action&pageSize=1`); the Shipments badge is unchanged.
- Links: `/shipments?tab=awaiting-acceptance|pickup-waiting|attention` redirect to
  `/orders?tab=<chip>` (`attention` is `courier-problems`), the work queue and dashboard rows link
  to Orders. A saved Shipments filter on a stage tab opens in Orders on the same chip with its part
  filters and a notice (`movedFrom`); FE-20261204-shipments-saved-filters-migrate covers a server-side
  conversion.
