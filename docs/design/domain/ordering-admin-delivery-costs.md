# As built: admin Deliveries list (Fulfilment > Deliveries, 2026-12-04)

The list reads `GET /reporting/admin/deliveries` and its `/export` since 2026-12-24 (delivery cost
report, PR 2.3 the API and PR 2.4 the page; rules in `docs/modules/reporting/notes.md`). The first part
below is the page as it is now; the second is the old API, which nothing calls any more.

This list is the **Deliveries** tab of `/delivery-costs`, beside **Invoices**; the menu item is named
Deliveries. The delivery cost report was a tab here until it moved to Analytics > Delivery costs
(analytics section, PR 6; docs/modules/reporting/notes.md). What an address opens:

- `?tab=report`, with `period=today|7d|30d|month` or `period=custom&from=&to=`, for who holds
  `reporting.delivery-report.view`: a redirect to `/analytics/delivery-costs` on the same period or range.
- `?tab=invoices`, for who holds `shipping.courier-invoice.view`: the courier invoices.
- Anything else, or nothing: the list, for who holds `ordering.order.view`. With only the invoice key it is
  the invoices, with only the report key the redirect to Analytics, and with the report and invoice keys
  the invoices.
- With the list, any of its conditions: `courier`, `fleet`, `deliveryMethod`, `state`, `freeDelivery`,
  `costStatus`, `sellerId`, `paidFrom` and `paidTo` (Market days), `sort`, `direction`. The figures of
  the report link this way, with the report's `period` (`from`, `to`): "View report" in the title row
  leads back to it. A value the list does not know is left out.

With one of the two keys there is no tab row.

## The page

- **Tabs**: All, Loss, Cost over cap, In progress, Delivered, Cancelled. With no link it opens on Cost
  over cap when something is flagged. A count that could not be read is left out.
- **Columns** shown at first: Order, Stage, Store, Courier, Delivery price, Free delivery, Refunded,
  Buyer paid, Courier cost, Result. To add: Paid, Customer, Delivery, State, Free delivery reason, Fleet
  quoted, Fleet price, Margin, Fallback fleet, Absorbed by platform, Courier fees, Paid to store by
  mistake, Seller order ID. Result was named Net; a saved choice with `net` shows it.
- **No amount is never zero**: Courier cost and Result say "No courier yet" / "Not yet", "No delivery",
  "Unknown" or "Not recorded". Zero free delivery, refund or fee reads "None". A result below zero has
  the badge Loss; an estimated cost says so.
- **Filters**: delivery method, courier (booked, else quoted), fleet quoted, state, free delivery
  reason, cost status and paid (a preset or a custom range). **Sorts**: paid, result, courier
  cost, buyer paid, fleet price, margin.
- **Export** holds the order reference, then the columns on the page; with Courier cost it adds the cost
  status, which says why a cost is empty.
- **Saved filters** keep their list key `admin.ordering.delivery-costs`.

## The old API (deprecated)

It goes with FE-20261224-remove-old-delivery-costs-endpoint.

`GET /ordering/admin/delivery-costs` and `GET /ordering/admin/delivery-costs/export` behind
`ordering.order.view`. One row per paid seller order that has a courier delivery quote (a pickup, an
order placed before quotes were kept and an unpaid order have none). A super list (CLAUDE.md rule 14):
tabs, search, filters, sorts, paging by the Market's List paging setting, CSV/XLSX export and saved
filters (list key `admin.ordering.delivery-costs`, shareable, generic lists routes).

- **Ordering's side** (`ordering.seller_orders` over the paid-at partial index, and the page's rows of
  `ordering.refunds`): the fleet
  quoted, the fleet's price (`delivery_quote_amount`), the platform's margin
  (`delivery_margin_amount`), what the buyer paid for delivery (below), the stage and the open
  "Cost over cap" flag. Tabs: `all`, `cost-over-cap`, `in-progress` (not delivered, cancelled or
  refunded in full), `delivered`, `cancelled` (cancelled or refunded in full before shipping). Filters:
  `q` (seller order id, order id or the order reference), `search` (store or customer name),
  `deliveryMethod` (instant, same_day, scheduled), `fleet`, `sellerId`, `paidFrom`, `paidTo`. Sorts:
  `paid`, `fleet-price`, `margin`, ties by id. The sort by buyer paid was removed on 2026-12-24: the
  amount is no longer one column. It comes back when the list reads from `reporting` (delivery cost
  report, PR 2.3). A filter saved with it still opens, newest payment first.
- **Shipping's side** (advisory, like the Shipments carrier progress): `shipping.deliveryCostsOf`
  (rule `shipping.carrier-delivery.view`, at most 100 ids, two reads in one read-only unit over
  `shipping.delivery_fallbacks` and `shipping.fleet_fees`) answers the fallback fleet, its price, what the
  platform absorbed, the cap and whether it passed it, and the fees fleets charged. It is read after
  the list's read unit has closed. An admin without the key, or a shipping failure, leaves every
  shipping field, the net, the fleet price and the margin null (`costsAvailable: false`); the list
  still answers (owner decision 4 Dec, after the security review: the platform's margin needs the
  shipping key too). A sort by `fleet-price` or `margin` without the key falls back to newest
  payment first, so the order never shows hidden figures. No filter uses the shipping side.
- **Buyer paid** = delivery price (`shipping_amount`, plus its tax when the tax is outside it) less free
  delivery (`shipping_discount_amount`, always the platform's money) less the delivery part of the
  refunds that **succeeded** (`refunds.shipping_gross_amount`). A pending refund is not taken off yet.
- **Net** = buyer paid less the courier's cost, in the Market currency; negative means the platform lost
  money on the delivery. Tax is included, so it is a gross margin before tax, not a profit. The
  courier's cost is the booked price of the fallback fleet when there was one (even when it is cheaper
  than the quote: the stored `difference` stops at zero, so it is not used), else the quote, plus the
  fleet fees. A courier cancelled after it was booked costs its fees only. Later refunds and courier
  changes change the net. `netStatus` says why a row has no net (never shown as zero):
  - `waiting`: no courier booked yet, or the fleet cancelled and no other one has it;
  - `not-counted`: cancelled or refunded in full before a courier was booked;
  - `unknown`: the fallback's price could not be read, or the fleet never answered a booking or a cancel.
  Both are null while the shipping side is not available. A courier counts as booked when
  `courier_booked_at` is set, the parcel was picked up, or shipping holds a fallback booking.
- **Not in Net yet:** delivery money credited to stores by mistake on courier orders before the seller
  ledger fix. The delivery cost report takes it off the result (its PRs 1.2 and 1.3).
- **Export:** `delivery-costs-<day>.csv|xlsx`, at most 10,000 rows, the selected rows (`ids`, at most
  200) or the list's own filter; fixed columns Order and Stage. A negative net is a CSV text cell that
  starts with a minus, so the export's formula guard writes it with a leading quote.
- **Tests:** `admin-delivery-cost-list-flow.spec.ts`, `admin-export-delivery-costs.spec.ts`,
  `shipping/application/delivery-costs.spec.ts`, `test/db/ordering-delivery-cost-list.db-spec.ts`,
  `test/db/shipping-delivery-costs.db-spec.ts`.
