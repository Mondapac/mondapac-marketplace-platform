# As built: admin Delivery costs list (Fulfilment > Delivery costs, 2026-12-04)

`GET /ordering/admin/delivery-costs` and `GET /ordering/admin/delivery-costs/export` behind
`ordering.order.view`. One row per paid seller order that has a courier delivery quote (a pickup, an
order placed before quotes were kept and an unpaid order have none). A super list (CLAUDE.md rule 14):
tabs, search, filters, sorts, paging by the Market's List paging setting, CSV/XLSX export and saved
filters (list key `admin.ordering.delivery-costs`, shareable, generic lists routes).

- **Ordering's side** (`ordering.seller_orders` only, over the paid-at partial index): the fleet
  quoted, the fleet's price (`delivery_quote_amount`), the platform's margin
  (`delivery_margin_amount`), what the buyer paid for delivery tax included, the stage and the open
  "Cost over cap" flag. Tabs: `all`, `cost-over-cap`, `in-progress` (not delivered, cancelled or
  refunded in full), `delivered`, `cancelled` (cancelled or refunded in full before shipping). Filters:
  `q` (seller order id, order id or the order reference), `search` (store or customer name),
  `deliveryMethod` (instant, same_day, scheduled), `fleet`, `sellerId`, `paidFrom`, `paidTo`. Sorts:
  `paid`, `buyer-paid`, `fleet-price`, `margin`, ties by id.
- **Shipping's side** (advisory, like the Shipments carrier progress): `shipping.deliveryCostsOf`
  (rule `shipping.carrier-delivery.view`, at most 100 ids, two reads in one read-only unit over
  `shipping.delivery_fallbacks` and `shipping.fleet_fees`) answers the fallback fleet, its price, what the
  platform absorbed, the cap and whether it passed it, and the fees fleets charged. It is read after
  the list's read unit has closed. An admin without the key, or a shipping failure, leaves every
  shipping field, the net, the fleet price and the margin null (`costsAvailable: false`); the list
  still answers (owner decision 4 Dec, after the security review: the platform's margin needs the
  shipping key too). A sort by `fleet-price` or `margin` without the key falls back to newest
  payment first, so the order never shows hidden figures. No filter uses the shipping side.
- **Net** = margin less absorbed less fleet fees, in the Market currency; negative means the
  platform lost money on the delivery. Null while the shipping side is not available, and null when a fallback happened but what it
  absorbed is unknown (a net there would look better than it may be).
- **Export:** `delivery-costs-<day>.csv|xlsx`, at most 10,000 rows, the selected rows (`ids`, at most
  200) or the list's own filter; fixed columns Order and Stage. A negative net is a CSV text cell that
  starts with a minus, so the export's formula guard writes it with a leading quote.
- **Tests:** `admin-delivery-cost-list-flow.spec.ts`, `admin-export-delivery-costs.spec.ts`,
  `shipping/application/delivery-costs.spec.ts`, `test/db/ordering-delivery-cost-list.db-spec.ts`,
  `test/db/shipping-delivery-costs.db-spec.ts`.
