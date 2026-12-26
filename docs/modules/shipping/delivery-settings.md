# Delivery settings and method availability

Owner: the shipping module. Delivery methods, the same-day cut-off, the scheduled window and the delivery margin are all rules about how goods move, and shipping already owns the fleet router and pickup availability. Ordering only asks (through the `DeliveryMethodPolicy` seam, which now calls the shipping facade) and fails closed if shipping cannot answer.

## What an admin controls

- Per Market (`delivery_settings`): which of pickup / instant / same_day / scheduled are on, the same-day cut-off (local time, default 12:00), scheduled days ahead (default 7, 1 to 30) and window length (default 2 hours, 30 to 480 minutes in 15-minute steps), the delivery margin and the rounding step. Saves are audited and use an expected version (409 on conflict).
- Per seller (`seller_delivery_methods`): the methods a seller does not support. Admin only, audited. Default for every existing and new seller: no restrictions, so every method the platform has on is available.

## Availability

Available = platform on, minus seller-unsupported, minus structural rules. Reasons when a method is not available: `platform-off`, `seller-unsupported`, `no-pickup-address` (pickup), `past-cut-off` (same_day). The cut-off is a wall-clock compare in the seller's fulfilment zone (the Market zone as fallback) using the injected Clock. Scheduled windows are checked on the local calendar (`window-in-past`, `window-too-far`, `window-length`, `window-missing`).

## Margin

`applyDeliveryMargin(quote, { margin, roundingStepMinor })` is pure. The buyer pays quote + margin, rounded UP to the step (1, 5, 10, 50, 100 minor units; 1 means none). Percent margins are half-up on the quote. Checkout quotes are not wired to it yet (package 5).

Migration: `20261025150000_shipping_delivery_settings` (with `down.sql`).

## Review in System requests

Saving the Market settings, setting a seller's methods, saving the fleets page and editing a fleet-selection model go live at once and open a review in Admin Inbox › System requests (area `delivery`, medium risk, on by default); a rejected or withdrawn change is restored by the module's reverters. Each write takes an optional `note` (required where the Market reviews the area) and answers `request`; the reads carry `review: {reviewed, risk}`. Creating a model cannot be undone (a model has no delete), so where the Market reviews the area it waits for a second admin's approval instead (kind `shipping.fleet-selection-model-create`, owner decision of 18 Nov 2026): `POST /shipping/admin/fleet-selection/models` takes `note`, files the proposal and answers HTTP 202 `{request: {id, number}}` with no model written (409 `system-requests.already-pending` with `details.pendingNumber` while a proposal of the same name waits); the approval creates the model as the approving admin, audited with `requestId`, or answers `changed-since` when another model took the name meanwhile. Where the area is not reviewed the model is created at once, as before. Details: `docs/modules/system-requests/notes.md`, "Hooked areas".

## Is this postcode in the delivery area? (public read)

`GET /shipping/delivery-area?postcode=` answers `{ delivers, region, area }`: whether the postcode is in a service area open for delivery, that area's code (null when it does not deliver, so an area that is not open yet is not disclosed), and the postcode's state code from the Market's `shipping.postcodeRegions` (null when no range holds it). When the areas cannot be read it answers 503 `shipping.unavailable`, so a caller can say "could not check"; the order-time check (`deliversTo`) keeps failing closed. How the buyer site uses it: `docs/modules/storefront/storefront.md`, "Delivery area on the buyer site".

## Limits for fleets are admin settings (commission, payouts and money settings PR 7, 26 Dec 2026)

Seven amounts of the Market file are now dated limits on the same page: the extra cost accepted when a dearer fleet takes over, the lowest and highest usable quote, and the highest order value of Uber Direct, Zoom2u, DoorDash Drive and Australia Post. The mechanism (`platform/dated-limits`) and its reasons are in ADR-0078.

- **Tables:** `shipping.limit_versions` (one row per change, a chain per setting, protected by a trigger) and `shipping.limit_locks`. The hard bounds are in `domain/delivery-limits.ts` and in CHECKs; change both together, in a new migration.
- **Reading:** quotes, routing and booking ask `DELIVERY_LIMITS_READER` once per call and pass the answer on. No row: the Market file. A failed or damaged read makes the call fail; there is no fallback to the file.
- **Two checks of the order value:** the router uses the limit in force. An adapter checks only the hard bound, so a booking the router allowed is never refused by an old file value.
- **Lowest and highest quote** may not cross, now or after a waiting change; the refusal is `validation.failed` with the field code `order`.
- **Lowering a fleet's order value** also counts for an order that is paid but not booked. If no other fleet can carry it, the booking answers that no carrier is available. A fleet that was asked before and never answered may hold the booking: then the answer is `unknown`, also when its limit went below the order, and nobody else is asked.
- **Sources of the hard bounds:** Australia Post sells cover for a domestic parcel up to A$5,000. No public maximum was found for the other three, so A$1,000 is our own bound; the contract decides.
- **A stored quote** is not checked against the limits again: it is charged for up to 10 minutes after a change.
- Weight, number of items and temperature of a fleet stay in the Market file: they describe what a fleet carries, not a money decision.
