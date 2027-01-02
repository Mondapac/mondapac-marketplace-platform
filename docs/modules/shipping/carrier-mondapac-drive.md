# Shipping: the real-time carrier, Mondapac Drive (SHP-02/03)

The `real_time_delivery` FulfillmentStrategy. A paid seller order whose pickup (the seller's
operating address) and drop-off (the customer's delivery address) both fall in a ServiceArea the
Market's carrier serves is booked with Mondapac Drive (repository `Mondapac/mondapac-drive`).

**Delivery models, package 1 (owner decision).** The seller never delivers and never chooses the
method or the provider: it only tells the platform an order is ready. The buyer chooses a method per
seller order (`pickup`, `instant`, `same_day`, `scheduled`; stored on `ordering.seller_orders`, with the
scheduled window as UTC instants; orders from before the column are backfilled `instant`). Booking
time: `scheduled` is booked for the buyer's window once its seller accepts the order (seller accept
flow, 30 Nov 2026: `ordering.seller-order-accepted.v1`, subscriber
`ordering.book-accepted-carrier-delivery`, one seller order at a time; where the Market's
acceptance step is off the order is accepted at payment and booked from `ordering.order-paid.v1`,
so a rejected or cancelled order never books a courier);
`instant` and `same_day` are booked when the seller marks ready (`ordering.seller-order-ready.v1`,
subscriber `ordering.book-ready-carrier-delivery`); `pickup` never books a carrier. When no carrier
can serve (`no-carrier`) or Drive refuses, shipping answers `no-carrier` or `refused` and ordering
sets `delivery_attention = 'no-carrier'` on the seller order (a "needs platform attention" state
for an admin); there is no `seller_managed` fallback any more. `ordering` asks the
`DeliveryMethodPolicy` port which methods a seller order may use (all four today; the platform and
per-seller settings plug in there). Drive receives the window as `window`
(`{ start, end }`; its booking schema is strict and refuses any other name).

## Flow

1. A `scheduled` seller order: `ordering.seller-order-accepted.v1` (its seller accepted it, or the
   platform accepted it at payment where the Market accepts automatically; one process since seller
   accept flow phase 2) -> ordering's subscriber `ordering.book-accepted-carrier-delivery`. An
   `instant` or `same_day` one: `ordering.seller-order-ready.v1` -> `ordering.book-ready-carrier-delivery`.
   Either opens the sealed delivery address and calls `shipping.bookCarrierDelivery` for that seller
   order. The payment's own booking (`ordering.book-carrier-deliveries` on `ordering.order-paid.v1`)
   was removed.
   Ordering imports shipping, never the reverse (no circular dependency).
2. Shipping checks the strategy, reads the pickup from sellers' `carrierPickup` (system rule, one
   audit row `sellers.pickup-details.read-for-carrier` per read), calls Drive outside any unit, and
   stores `shipping.carrier_bookings` plus `shipping.carrier-delivery-progressed.v1` in one unit.
   Drive books once per merchant and `externalReference` (the seller order id), so a retry after a
   lost answer gets the first delivery back.
   Whichever comes last, the booking or the seller's "ready", tells the courier that the parcel is
   ready (`shipping.signalCarrierReady`): ordering reads the seller order afresh when shipping
   reports a booking (`shipping.carrier-delivery-progressed.v1`, an admin's rebook too), and for a
   `scheduled` one on `ordering.seller-order-ready.v1`. A repeat is harmless. A fleet without such a
   signal is left alone, and so is a seller order refunded in full or on its way to it.
3. Drive's signed webhooks move the booking forward only. Each change of progress publishes
   `shipping.carrier-delivery-progressed.v1` (ids only). Ordering's subscriber
   `ordering.record-carrier-progress` reads the current state and records picked up as shipped
   (carrier name and Drive's delivery id as the tracking reference, with `ordering.order-shipped.v1`)
   and delivered as delivered.
4. `shipping.cancelCarrierDelivery` cancels a booking not yet picked up. A paid order cannot be
   cancelled (only refunded), so the trigger is a refund: when Stripe confirms one, ordering
   writes `ordering.refund-succeeded.v1` (ids only) and its subscriber
   `ordering.cancel-carrier-after-refund` cancels the delivery once every unit of the seller order
   is refunded. A partial refund leaves the delivery. If the carrier has already picked it up,
   `ordering.carrier-delivery-not-cancelled-after-refund` is logged at warn for an admin.

| Drive status                                | Progress  | Seller order                    |
| ------------------------------------------- | --------- | ------------------------------- |
| SCHEDULED, DISPATCHING, ASSIGNED, AT_PICKUP | booked    | to ship                         |
| PICKED_UP, AT_DROPOFF                       | picked-up | shipped                         |
| DELIVERED                                   | delivered | delivered                       |
| DELIVERY_FAILED, RETURNING, RETURNED        | exception | unchanged (an admin follows up) |
| CANCELLED                                   | cancelled | unchanged                       |

An unknown status is recorded as taken and changes nothing. A final state is never left, with one
exception below, and a cancellation after pickup is ignored.

**A second attempt.** Drive can send the courier back to the door after `DELIVERY_FAILED`. It tells it
with `delivery.status-changed` to `PICKED_UP` (`previousStatus` `DELIVERY_FAILED`), then `AT_DROPOFF` and
`DELIVERED`. Webhooks come in no order, so the booking keeps the `occurredAt` of the newest status
(`carrier_status_at`; one in the future counts as now). From `exception` a Drive booking goes back to
`picked-up` only with a later event, and a failure older than that line is ignored. `DELIVERED` is always
taken. A newer failure or return moves the line, without a new event of ours. Before an admin's rebook we
cancel the old delivery; when Drive refuses and says that it is moving or delivered, the rebook is refused
(`shipping.rebook-not-allowed`). Open: a failed parcel that Drive still holds can be rebooked and tried
again there (FE-20270101-rebook-while-drive-holds-parcel). The seller order keeps its
`carrier-exception` flag until it is delivered, so an admin keeps an eye on the second attempt. Other
fleets keep the old rule: their `exception` is final.

## The fee at checkout (delivery quotes)

Owner decision (delivery models, package 5): the buyer pays the fleet quote plus the admin-set
margin. The seller flat fee is removed.

- `ordering.delivery-quotes` (`POST /orders/delivery-quotes`, saved address only) calls
  `shipping.quoteDeliveries`: per seller and per delivering method (instant, same-day, scheduled)
  the fleet the active selection model picks is asked for a price. The quote (fleet price, margin,
  total, expiry) is stored on the server, held for 10 minutes or until the fleet's `expiresAt`.
- Checkout sends the `quoteId`, never a price. `shipping.chargeDelivery` loads the stored quote;
  an expired one is asked again, and a changed total answers `ordering.delivery-quote-changed`
  (409) before anything is reserved. The charged quote is frozen on the seller order
  (`delivery_quote_*`, `delivery_margin_amount`).
- A quote sends the postcode, suburb and region of the saved address only, never free text. The
  street, names and phones go to Drive only at booking.
- A quote outside the range in force (an admin limit; `quoteBounds` of the Market file is its start), in another currency or that fails is no quote for
  that method; a method with no fleet is shown as unavailable.
- Drive's `total` includes tax, so the delivery price is always tax-inclusive, with the tax shown
  apart through the Market TaxStrategy.
- If the router books a fleet other than the charged one, the platform absorbs the whole difference.
  Above the limit in force (an admin limit; it starts at `shipping.fleetFallbackAbsorbCapMinor`,
  AU 1000), or when the booked price is unknown, `shipping.delivery-fallback-over-cap.v1` raises the
  admin notice `admin.delivery-fallback-over-cap`. The buyer is never charged more after payment.
- Fees a fleet charges the platform (cancel, waiting, return) go to `shipping.fleet_fees` through
  `ShippingFacade.recordFleetFee`, for a fleet that reports only these; the hook deduplicates by
  `externalRef` per fleet. Drive reports every charge and is not written there: see "What Drive
  really charged".

## The parcel

Weight, volume and temperature come from the products (`shipping/domain/delivery-parcel.ts`):

- Ordering reads each line's shipping weight and size (variant), storage temperature and dangerous
  goods class (product) through `catalog.offerShippingSafety` and hands them to shipping as `goods`.
  When the catalog cannot be read, no price is given (`ordering.check-unavailable`).
- Weights and volumes add up; the coldest temperature of the basket holds for all of it. What a
  product does not state never makes the parcel lighter or smaller than the Market's default
  (`shipping.realTimeCarrier.parcel`). A dangerous class is sent to the fleet choice under its own
  name and as `hazardous-materials`.
- The fleet choice uses the parcel: a fleet that does not carry its weight, temperature or class is
  not asked. Drive's temperatures are `shipping.realTimeCarrier.temperatures` of the Market (the
  default parcel's temperature when it is not stated).
- The quote keeps its parcel (`shipping.delivery_quote.parcel`) and is charged only for the same
  parcel, item count and value; otherwise the fleets are asked again, and another total answers `shipping.quote-changed`.
- The order keeps the parcel it was priced on (`delivery_parcel`), and the booking sends that one,
  also when the seller edits the product later. Orders from before this column use the default.
- Drive's contract has no field for a dangerous goods class, so Drive is never given such a parcel
  (`config-carrier-policy.ts`), until its contract has one.

## Drive API calls

- `POST /delivery/deliveries` with `externalReference`, `pickup` and `dropoff`
  (`address` as one line, `postcode`, `contactName`, `contactPhone`, optional `notes`),
  `parcel` and, from the Market config, `mode`. No `point`: the marketplace stores no coordinates,
  so Drive geocodes the address.
- `POST /delivery/quotes` with `pickup` and `dropoff` as `{ postcode, address }` (both the
  postcode), `parcel` and `mode`. `total` (`{ amount, currency }`, minor units
  as decimal text), `expiresAt` (our quote never holds longer than Drive's) and `dropoffEtaMinutes`
  (shown to the buyer for an instant delivery) are read. `expectedTotal` is not sent at the booking:
  the buyer has paid by then, so a dearer delivery is booked and not refused.
- The booking sends `displayReference`, the seller order's number as the buyer knows it
  (`MP-7K3D-9QXA-2`): Drive's SMS and tracking page show it instead of our id. Drive's webhooks and
  our keys keep `externalReference`.
- `GET /billing/fee-lines?recordedFrom=&after=&limit=` reads the charges of all our deliveries
  (the catch-up job). Pages of 100: an answer over 64 KB is refused by our client.
- Any 4xx but a 429 means that Drive did not do it: the next fleet is tried, or there is no price. It is
  logged as `shipping.drive-refused` with the status and Drive's error code only. A 422 about the trip
  (`quote.no-vehicle`: over 500 kg, 3,000 litres or 100 km in AU; `service-area.*`, `schedule.*`,
  `address.*`) or a 409 (the delivery moved on) is information. Everything else is a warning to look into: `validation.failed` is our
  request, `access.*` and `api.*` are the key, its permission or a switch.
- `POST /delivery/deliveries/:id/cancel` with `{ "reason": "..." }`. A 409 (picked up already)
  is taken as not cancellable.
- The booking also names, when it is known: `prepMinutes: 0` for a parcel that is ready (without it
  Drive adds the Market's usual preparation time to an on-demand order), `dropoff.language` (the
  language the buyer keeps on the account, for Drive's SMS; a tag Drive would refuse is left out, and
  an admin's rebook has none) and `checkoutFee` (what the buyer paid for the delivery, net of
  discounts and with its tax). Drive keeps `checkoutFee` for the settlement only; its own price is
  what the delivery costs.
- `POST /delivery/deliveries/:id/ready` without a body. A 409 (`ready.too-late`, picked up already) is
  taken as nothing to do.
- No merchant field: Drive's merchant is the API key's, and its schemas reject unknown fields.
- Headers: `Authorization: Bearer <MONDAPAC_DRIVE_API_KEY of the Market>` and `x-market-id`.
- Client: a timeout per attempt (the whole call at most 6 s); retries with backoff (`backoffMs * 2^(n-1)`) on a 5xx, a 429 (not on a quote, which is then no quote at once), a timeout
  or a network fault, never on a 4xx; redirects refused; a circuit breaker per Market, endpoint and kind of call (book, cancel, quote, ready), so failing
  quotes never stop bookings.
  Only the delivery id, status, `trackingUrl` and price (`quote.total`) are read from an answer; the
  echoed stops are dropped. Drive prices a booking from the full addresses, so that price may differ
  from the checkout's quote; today it is used when Drive replaced the fleet the buyer was charged for.

## Webhook

`POST /shipping/carriers/mondapac-drive/webhook/<MARKET>`, raw body, no session or Origin. This is
the format Drive's notifications package emits (Drive `docs/notifications/webhooks.md`).

- `Drive-Timestamp`: Unix seconds. `Drive-Signature`: `v1=<hex>[,v1=<hex>]` (up to 4, one per
  secret during a rotation), each the lower-case hex HMAC-SHA256, under the Market's
  `MONDAPAC_DRIVE_WEBHOOK_SECRET`, of `<timestamp>.<raw body bytes>`.
- The request is accepted when the timestamp is within 300 seconds of now and one `v1` matches
  (constant-time comparison).
- Body: `{ id (UUID), type, occurredAt, marketId, data: { deliveryId, externalReference, status,
... } }`. The types `delivery.booked`, `delivery.status-changed`, `delivery.cancelled`,
  `delivery.delayed` and `delivery.fee-line-recorded` are applied; any other type answers 200 and is
  dropped. The courier's subscription must name `delivery.delayed` and `delivery.fee-line-recorded`,
  or no delay ever arrives and a charge only comes with the catch-up job.
- Each event is taken once by `id` (`shipping.carrier_events`), in the same unit as the booking
  change and its outbox event.
- Answers:
  - 200: applied, duplicate, unchanged or ignored.
  - 400: bad signature, a malformed body, a `marketId` other than the path's, or a `deliveryId`
    other than the booking's.
  - 404: no booking for the reference yet (Drive retries).
  - 415: not JSON.
  - 503: no secret for the Market.

### A late delivery (`delivery.delayed`)

- Drive sends it when it expects to miss the promised time: `status` is `DELAYED`, with `dueAt`,
  `estimatedArrivalAt` and `lateMinutes`. It is a kind of event of its own, never a progress: the
  booking's progress, `carrier_status` and `updated_at` stay as they are and nothing is published.
- Stored on the booking: `due_at`, `estimated_arrival_at`, `late_minutes` and `delayed_at` (the
  event's `occurredAt`). The newest prediction counts; an older one that arrives later changes
  nothing, and so does a delay after the delivery has ended. An `occurredAt` in the future counts as
  now. A time more than a year away, or an arrival before `dueAt`, answers 400 (in a proof: no proof).
- Every check of a status event holds here too: signature, Market, a booking of Drive with the same
  delivery id, each event once, save by version.
- Shown while the delivery is open, with the new time in the delivery's zone (the seller's operating
  zone, else the Market's): Shipments and the order page in the admin panel, the seller's order page
  and the buyer's order page. The admin order page keeps the last expected time after the end.
- We send the buyer no message about it: Drive sends its own SMS.

### What Drive really charged (`delivery.fee-line-recorded`)

Drive calculates the price of a delivery and announces it; we never calculate one. Every line it
charges is one insert-only row of `shipping.carrier_charges`, unique by `(market_id, fleet,
external_ref)` (Drive's line id), so a repeated message changes nothing.

- **Kinds.** `delivery-fee`, `waiting-fee`, `cancellation-fee` and `credit` (the only one below zero). A line of
  another kind is not stored: it is logged as `shipping.carrier-charge-unknown-kind` and answers 200.
  A malformed line answers 400.
- **Checks.** As for a status event: signature, Market, a Drive booking with the same delivery id. The
  currency must be the Market's. Our sum of the lines is the total; Drive's own `total` is never
  stored, and a difference is logged.
- **A replaced booking** keeps its lines: they belong to the seller order and are shown apart.
- **Catch-up.** `shipping.collect-carrier-charges` runs every 15 minutes in the worker, for the fleets
  that can answer. It reads from a stored point per Market and fleet
  (`shipping.carrier_charge_cursors`), 10 minutes back, never past now. The point is stored, not taken
  from the newest line held: a later webhook would hide an earlier line that was lost.
- **Recheck.** `shipping.recheck-carrier-charges` reads the last 7 days again once a day, without
  moving that point. It finds the charge of a booking that was stored hours later (a call that timed
  out and an admin settled) and a line of a kind that a newer release knows.
  A booking stored more than 7 days after its charge still misses it, and the recheck stops after 200
  pages (`shipping.carrier-charges-more`): `FE-20270102-courier-charge-recheck-limits`.
- **Over the cap.** A booking keeps the quote the buyer was charged for (`charged_quote`). When
  the charges of the booking pass it by more than the limit in force, `charges_over_cap_at` is set once
  and `shipping.delivery-charged-over-cap.v1` is published: the admin notice and the "Cost over cap"
  flag of the order, as for a dearer fallback. It is a type of its own, because the outbox holds one
  event per aggregate and version, and it is not raised when the fallback to this fleet was flagged
  already. The buyer is never charged more. Drive charges a ride at its end, and the "Cost over cap"
  chip shows open parts only, so the notice is what an admin sees
  (`FE-20270102-over-cap-after-delivery`). A booking from before this release holds no quote and is
  never flagged.
- **In the reports.** The courier price is, in this order: the confirmed invoice, the fleet's own
  charge, the booked price, the quote. `reporting.delivery_costs.price_source` says which. A charge
  that a confirmed invoice bills is left out, so nothing counts twice. A credit is left
  out when a counted invoice line gives back the same amount. The report compares a billed trip with
  what the fleet charged, not with the quote.
- Comparing an invoice with these charges instead of the booked price is not built:
  `FE-20270101-invoice-check-against-courier-charges`.

### How it was handed over (`data.proof`)

- Optional on a `DELIVERED` event: `{ method: 'pin' | 'photo' | null, deliveredAt, attempt,
temperatureCelsius }`. Stored as `proof_method`, `proof_attempt` and `proof_temperature_c`.
- `pod_recorded_at` is set from `deliveredAt` only when there is a `method`: a handover without a PIN
  or a photo is not a proof.
- A missing or malformed proof never refuses the delivered status. It is then stored without one.
- Only the admin order page shows it. The picture itself stays with Drive.

## Configuration

- `shipping.realTimeCarrier` in `config/markets/<CODE>.json` (see `config/markets/README.md`).
- The secrets `MONDAPAC_DRIVE_API_KEY` and `MONDAPAC_DRIVE_WEBHOOK_SECRET` (`.env.example`).
- Or both in the admin panel, Settings > Connections (ADR-0080): a set saved there takes the place of the
  server's. The old webhook secret counts for 24 hours after a change.
- The carrier is on only with `shipping.realTimeCarrier.enabled: true` and both secrets (fail closed). Switched off in every
  shipped Market file since 2026-12-27. Status events of deliveries on their way are taken as long as the secrets are there.

## Personal data

The two stops (names, phones, addresses) and the buyer's language go to Drive only. They are never
stored by shipping, logged or put in an event or an error.

## Limits and open items (security review, Hassan, 2026-10-24)

- One carrier call (every attempt, timeout and backoff) must fit in 6 s (`MAX_CARRIER_CALL_MS`,
  checked when the Market config loads), because it runs inside an event handler with a 20 s
  budget. The booking handler starts a next seller order only while one more booking and the
  inbox unit still fit; otherwise the delivery is retried and the seller orders already booked
  answer at once.
- A refund in full before pickup cancels the delivery (step 4). Progress on an order that is no
  longer confirmed is logged at warn as `ordering.carrier-progress-on-unconfirmed-order`.
- Before the secrets are set for a production Market, replace the placeholder `baseUrl` in
  `config/markets/AU.json`.
- An answer body over 64 KiB is not read and counts as no answer.
- Follow-up: a retention job for `shipping.carrier_events`.

## Fleet router and selection models (delivery models, package 3)

The seller never chooses a method or a fleet. The platform picks the fleet per seller order from
the buyer's method and the fleets' state. Drive is now one fleet behind the same port as the
others (`CarrierGateway`: `fleet`, `capabilities(market)`, `book`, `quote`, `cancel`, `status`).

- **Candidates.** A fleet is a candidate when `capabilities(market)` is not null (OFF) and it
  serves the method, the temperature, the item count, weight and declared value, no prohibited
  class, and the stops: both ends in its `serviceAreas`, or, for `outsideCityAreasOnly`, a
  drop-off in no service area.
- **Ranking.** The admin picks one model per Market and method (`shipping.fleet_selection_*`):
  `cheapest` (lowest quote), `weighted` (weights over price, ETA and reliability) or
  `fixed_priority` (an ordered list; fleets not on it are not used). Without an active model the
  built-in order is Drive, Uber Direct, Zoom2u, DoorDash Drive, Australia Post. Quotes are asked only when the
  rule needs them and more than one candidate exists. Drive wins ties. A weighted score uses
  integer arithmetic; a fleet with no ETA scores 0 on it.
- **Reliability** is a 0 to 100 score per fleet and Market that an admin sets (default 50 when
  unset). A score computed from delivery history comes later and will replace the stored one.
- **Booking.** The first ranked fleet is booked; the next one is tried only on
  `carrier.not-configured`, `carrier.refused` or a capability mismatch. `carrier.unauthorized`
  (401/403, nothing was booked) also falls back, logged at warn: it is an ops problem.
  `carrier.unavailable` from a fleet with `idempotentBooking: false` is never retried and never
  replaced, because the order may already be booked: the seller order gets
  `delivery_attention = carrier-unknown` for an admin. For an idempotent fleet the same fleet is
  tried first on the next attempt. Nothing able to serve gives `no-carrier`.
- **Attempts.** `shipping.fleet_booking_attempts` is written before each book call and kept on
  `unavailable`, so a retry goes to the same fleet, or answers `unknown` with no call for a
  non-idempotent one. It is cleared on a booking, a refusal, not-configured and unauthorized.
- **Cancel.** The booking row holds the fleet (`carrier_bookings.fleet`). For a non-idempotent
  fleet a cancel answered `carrier.refused` may be a lost first answer, so it is not read as
  "still booked": the order gets `delivery_attention = cancel-unknown`.
- **Webhooks and status.** Each adapter has a pure `toFleetStatus(raw)` onto `pending`,
  `assigned`, `picked_up`, `delivered`, `cancelled`, `returned`, `failed`. The Drive webhook maps
  its status through it and then onto the booking progress; its signature check is unchanged. A
  Drive event for a booking of another fleet is refused.
- **Cost over cap.** When a fallback fleet's extra cost passes the Market's cap,
  `shipping.delivery-fallback-over-cap.v1` (besides the admin notice) is consumed by
  `ordering.record-fallback-over-cap` (and `shipping.delivery-charged-over-cap.v1`, for a courier that
  charged more than its quote, by `ordering.record-charged-over-cap`), which sets `seller_orders.fallback_over_cap_at` once. It is
  not a courier problem and never touches `delivery_attention`. Shipments shows it as the "Cost over
  cap" chip of Needs action (`costOverCap=true`, its own count) and a badge on the row, only while
  the seller order is not delivered, cancelled or refunded in full. Seller orders flagged by an event
  before this column existed are not backfilled: the platform had no real over-cap data at the time
  (4 Dec 2026), and a migration may not read shipping's schema. If such rows ever exist, replay the
  outbox events or add a shipping facade read in a one-off script.
- **Courier problems.** A carrier progress of `exception` (failed, returning or returned) or
  `cancelled` (the fleet cancelled) sets `delivery_attention = carrier-exception` or
  `carrier-cancelled` on a to-ship or shipped seller order (not one cancelled or refunded in full;
  an older `no-carrier`, `carrier-unknown` or `cancel-unknown` stays). A later delivery clears it
  (a pickup after a failed attempt does not, only `carrier-cancelled` clears on pickup); a part later
  cancelled or refunded in full drops out of the filter, the counts and the badge,
  so the order shows in Shipments, Needs action, Courier problems and in the menu badge until then.
- **Admin.** `GET/POST/PUT shipping/admin/fleet-selection[...]` (permissions
  `shipping.fleet-selection.view` and the protected `.manage`); every create, edit, activation
  and reliability change is audited. The page (active model per method and reliability per fleet)
  is saved with one `PUT shipping/admin/fleet-selection` in one transaction, guarded by a page
  version (`shipping.fleet_selection_settings`, one row per Market, 0 before the first save; `GET`
  returns it as `version`); a stale `expectedVersion` answers 409
  `shipping.fleet-selection-conflict`. The per-method and per-fleet PUTs are removed.
- **Admin carrier detail for the order page (2026-12-04, Fulfilment phase 4).** Facade
  `adminCarrierDetail(context, sellerOrderId)` (use case `shipping.admin-carrier-detail`, rule
  `permissions [shipping.carrier-delivery.view, ordering.order.view]`; the order key is named by its
  string because shipping may not import `ordering`). Answers `AdminCarrierDetailView` or `null`
  when the seller order has no booking: fleet, progress, `carrierStatus` (same shown shape),
  `carrierReference`, `trackingUrl`, `proofOfDelivery`, `proof`, `delay`, `bookedAt`, `updatedAt`, `lastPolledAt`,
  the fallback `fleetCost` (charged and booked fleet, prices, what the platform absorbs, cap,
  over-cap), `feesPaid` (sum of `fleet_fees`) and `charges` (what the fleet charged, by kind). One
  read-only unit: the booking row, the `delivery_fallbacks` row, a `groupBy` sum of `fleet_fees` and
  the `carrier_charges`, all by `(market_id,
seller_order_id)`. `ordering` reads it through `GET ordering/admin/orders/:orderId/delivery`
  (`ordering.admin-view-order-delivery`), one call per part; a refusal or failure answers
  `available: false`, never "no courier".
- **Carrier progress for admin lists (2026-11-16).** Facade `carrierProgressOf(context,
sellerOrderIds)` (use case `shipping.carrier-progress-of`, rule `permissions
[shipping.carrier-delivery.view]`: a plain key of scope `platform`, not protected, held by the Viewer seed role from
  version 36). Ids are deduplicated, then capped at `MAX_CARRIER_PROGRESS_IDS` (100), else
  `validation.failed`. One `findMany` in a read-only unit on the unique
  `(market_id, seller_order_id)` index, selecting only the seller order id, the seller id (for the zone), `fleet`, `progress`,
  `carrier_status`, `updated_at`, `pod_recorded_at` and the four columns of a delay (never `carrier_reference` or
  `tracking_url`). Each answer holds exactly `fleet`, `progress`, `carrierStatus` (null unless it
  matches `^[A-Za-z0-9][A-Za-z0-9_.-]{0,59}$`, so a leading `-` is refused too), `updatedAt` (when the platform recorded the last change of
  progress or status, not the carrier's event time; a poll that changes nothing leaves it) and
  `proofOfDelivery` (from `pod_recorded_at`) and `delay` (only while the delivery is open).
- **Delays for the buyer and the seller (2027-01-01).** Facade `deliveryDelays(context, { orderId,
sellerOrderIds })` (use case `shipping.delivery-delays`, own resources, at most 50 ids). It answers the
  open late deliveries of that order only, and to a seller only its own. Ordering calls it after its
  own ownership check; when it fails the order page is shown without the delay.
- `GET /delivery/deliveries/:id` answers the delivery as a booking does, for `status()`.
- **Assumed Drive fields** (not in Drive's contract yet; read when present, ignored otherwise): `etaMinutes`, `expiresAt` and `trackingUrl`
  in answers. The Drive quote request is unchanged (postcode only).
- **Not here:** admin cut-off, window, margin and enabled-methods settings (package 4) and the
  checkout quote wiring (package 5). `shippingFees` still quotes Drive only.
