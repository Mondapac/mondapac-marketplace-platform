# sellers: implementation notes

## Store names in the admin panels (BUG-043 follow-up, 2026-11-29)

`sellerSummaries` gives only the approved public store name (rule `anonymous`), so an admin list
showed «Unnamed seller» for every seller not approved yet. The facade method `adminSellerNames`
(rule `permissions [sellers.seller.view]`, the key of the admin Sellers list) answers the approved
public name and, for a seller without an approved revision, the store name of its file (the draft),
flagged `approved: false`. Never the legal name or an address. One statement per batch of at most
100 ids on `sellers.seller_files`.

Other modules read it through `readAdminStoreNames` (exported by `sellers`): for an authenticated
admin it asks `adminSellerNames`; an admin without the key (`access.denied`) and every other caller
(customer, seller, system) get `sellerSummaries` as before, so the buyer site and the seller panel
never see a draft name. Adapters on it: payments (`SellerNames`), commission-payouts (payouts,
disputes), catalog (`SellerNamesReader`: products, review queue, variant requests, category
proposals, missing-details email), certification (certificate and issuer queues) and dashboard
(admin KPI top sellers). Ordering and pricing keep the public name (an unapproved seller has no
orders or Offers). The store-name search stays on approved names (FE register item
`FE-20261129-admin-search-unapproved-seller-name`).

## Allergens handled on site (diet and allergen plan, DA1 part 3, 2026-12-19)

Decision P2 of the diet and allergen plan (`handoffs/diet-allergens/build-brief.md`): a seller
may declare the allergens handled in the kitchen or shop, and catalog adds them as "may contain"
to every fresh product of that seller's own (`effectiveMayContain` in catalog's
`domain/food-facts.ts`).

- Stored on `sellers.store_profiles.handled_allergens` (`TEXT[]`, empty = none declared) with
  who and when changed; codes come from `ALLERGEN_CODES` in the shared kernel, put in that
  list's order, each once, at most 32 (CHECKs on size, no NULL element, changed-by pair). The
  table-level grant already covers the new columns, so `expected-privileges.ts` is unchanged.
- It shares the store settings row version with the minimum order: a save names the version it
  read (`conflict.stale` otherwise). `PUT /sellers/store-settings/handled-allergens`, rule
  `sellers.store-settings.edit`, approved sellers only; the read answer carries the list.
- Audit `sellers.handled-allergens.changed` (before and after lists); a save that changes
  nothing writes, audits and publishes nothing. A change appends
  `sellers.handled-allergens-changed.v1` (seller id only, its own aggregate id at version 1) so
  search re-indexes the seller's Offers (DA2 part 3); catalog itself reads the list live through
  `SellersFacade.handledAllergensOf(context, sellerIds)` (approved sellers only, up to 100 ids
  per call; an unknown or unapproved seller is absent, so catalog adds nothing for it).
- Not built here: the seller panel page (DA3) and the buyer wording (DA4). A code that the
  Market's own allergen list does not carry is kept but shown only where the Market lists it.

## Certificates on the store page (panel-site links PR 4, 2026-12-23)

`GET sellers/stores/:slug` gains `certifications: { code, name, description }[] | null` and an
optional `locale`. The list `GET sellers/stores` does not carry it.

- **What it says.** The active certification types with `THIRD_PARTY_DOCUMENT` (CERT-24: never a
  self-declared one) the seller holds a valid certificate of now, by certification's
  `sellerValidCertificateTypes`, the measure the store directory and `evaluateClaims` share. An
  expired, withdrawn or only submitted certificate gives nothing. It is about the store, never about
  a product: a product label is still decided by `evaluateClaims` alone.
- **What it never says.** No certificate number, file, certifier, date or review state.
- **`[]` and `null`.** `[]` is "none". `null` is "could not be read" (a refusal, a fault or more than
  1.5 seconds): the store page still answers, and the buyer site hides the Certificates tab.
- **Language.** The asked locale, then its base language, then the Market's default locale, then any
  language the type has. A malformed `locale` is 400 `validation.failed`. The buyer site sends it
  only for a language other than its default, so the default read keeps one entry with the proxy's
  existence check in the page-read cache.
- **Wiring.** Port `StoreCertificateLabels`, late-bound in `SellersModule` and bound to
  certification by `SellerStoreProfileModule` (certification imports sellers).
- **Asked for, not always there.** `PublishedStoreRead` reads the labels only when its input has
  `certificates`. The facade's `publishedStore`, which the buyer assistant uses, does not ask, so no
  certification data reaches a model through it (ADR-0019 R1).
- **Deploy order.** API first, then web: an older API refuses the `locale` query with 400. Without the
  field the web shows no tab.
- **Later.** FE-20261223-storefront-store-certificate-details: certifier and expiry on this tab.

## Opening hours and special days (ADR-0064; seller panel upgrade PR 1.1a, 2026-12-24)

- **HTTP.** `GET /sellers/store-hours` (`sellers.store-hours.view`) and `PUT /sellers/store-hours`
  (`sellers.store-hours.manage`): `{ expectedVersion, week | null, specialDays }`, whole. `week: null`
  follows the Market's hours; an empty week is refused. The answer carries the Market's week and the limits.
- **What a save refuses.** Periods that overlap (also over midnight, from Sunday into Monday, and a
  special day against its neighbours), closed special days in a row over `closedDaysMax` (weekly days off
  between them count), and hours in which the Market's acceptance minutes do not fit into the 60-day
  walk from every possible payment time. A label passes the claim check and the content filter.
- **For other modules.** `SellersFacade.storeSchedulesOf(context, sellerIds)`, up to 100 ids: each id has
  a schedule, `unreadable` or `no-approved-seller`. Read a schedule only with the functions the contract
  exports: `isStoreOpenAt`, `nextOpeningAt`, `addOpenMinutes`, `openSpans`, `storeStateAt`. On the Market's
  week they answer exactly as ordering's own functions do (tested).
- **Effect on orders.** Checkout reads the schedules behind the Market's switch, off by default (PR 1.2;
  `docs/modules/ordering/notes.md`). For it the contract also exports `deliverySpans`: the time a
  scheduled window may lie in, which is the open time, on the Market's week too (ADR-0069).
  `isWeekKeptBetween` says whether no special day, closed days or pause of the store closes a time.
  The deadlines after payment (PR 1.3) also use `nextWorkingDayEnd`: when the first later local date on
  which the store opens ends. `sellers.storeHours.pickupDaysAheadMax` of the Market file is how many
  local days ahead a closed store may open and still take a pickup.
- **Limits** are admin settings of the Market (Settings › Orders › Order acceptance, PR 1.7), read by the port
  `StoreHoursLimitsPolicy` through `SettingsFacade.storeHoursLimits`; `sellers.storeHours` of the Market
  file is only their initial value. `daysAheadMax` stays in the Market file. Unreadable limits refuse
  the save, never guess. A new limit counts from the store's next save; nothing stored is cut.
- **Audit.** `sellers.store-hours.changed` holds the hours as numbers and only says that a label changed.
- **Panel page (PR 1.4).** Settings › Store › Opening hours, `apps/seller/src/store-hours`. Own hours
  off sends `week: null`; special days in a row with the same hours and name are one row. The GET also
  carries `enabled` (the Market's switch, `order-acceptance-store-hours` of settings) and `calendar`
  (`sellers.specialDayCalendar` of the Market file: published holidays of the store's zone, and
  occasions by name). While the switch is off the panel's server takes both keys out of the session
  (`src/server/store-hours-switch.ts`, kept for a minute per Market), so menu, hub, search and page are
  gone together; the API still answers. "Close for days" on the page is `store-hours/closing`: it saves at
  once, apart from the page's save bar, and Close works only for the orders of the last preview.
- **Not built here.** A change history for the page (FE-20261224-store-hours-history).
- **Default roles (team access revision 2, `docs/design/domain/identity.md` 5.6).** Store Manager gets the
  three keys, Order Fulfilment the view and the status. In an existing store they wait until its owner
  confirms "Update team access".

## Sellers on the map (seller map PR 2, 2026-12-25)

- **`SellersFacade.sellerMapSellers`**: every seller that is approved, suspended or waiting for its first approval, with
  the postcode of the approved revision, or of the submitted one while it waits. A change under review moves nobody.
  Registered without a submission, or rejected: not on the map. Keys `sellers.seller.view` here and
  `identity.seller-access.view` in `identity`.
- **`SellersFacade.openSellerMapPostcode`**: one postcode with names, 50 a page; also
  `sellers.business-details.view`. Each page writes `sellers.seller-map.postcode-opened` (postcode and count, no id, no
  name) in the unit that reads the names (ADR-0074 decision 7.3).
- **Statuses** are defined once, in `domain/seller-map.ts`: `dashboard` applies them. Selling needs the orders of `reporting`,
  which this module may not import, so the filters of the map in the Sellers list get their seller ids from outside.
- **`SellersFacade.mapSellerList` and `mapSellerExport`** (PR 4): the Sellers list, view `all`, limited to the ids
  `dashboard` gives (`SellerListLimit`). Search, named ids and every other filter only narrow them. With a postcode they need
  `sellers.business-details.view` and write the same audit row, with the names of that answer, in the unit that reads them.
  Above 10,000 ids: `search.too-broad`.
- All are contract only; `dashboard` serves them.

## Store breaks in bulk (seller map PR 3, 2026-12-25)

- **Read.** `SellersFacade.storeBreaksOf(context, sellerIds)`, up to `MAX_BULK_SELLER_IDS` (5,000) ids in
  one call: for each id `none`, `break` (`paused` until an instant, or `closed` with its last local date),
  `unreadable` or `no-approved-seller`. Contract only, no HTTP route. Rule `sellers.seller.view`. For the
  admin seller map, composed in `dashboard`.
- **Same answer as the state.** `storeBreakAt` is the `paused` and `closed` of `storeStateAt` (tested hour
  by hour). A store that is only outside its opening hours is on no break. The pause reason and the
  store's message are not in the answer.
- **The Market's switch off** means `none` for every approved store: no order looks at a status then.
- **Why not `storeSchedulesOf` with a higher limit.** Measured with 5,000 stores (10 special days each,
  500 on a pause): reading the whole schedules took about 4 s, and `storeStateAt` walks 60 days, about 10 ms
  a store, about 48 s of blocked CPU. The bulk read takes the open status rows, and the hours only for
  stores whose planned closed days began in the last 48 hours, as the evening before may still run:
  about 0.4 s. A closing that has passed keeps its open row but costs no read of hours. No screen of the map shows opening hours. `storeSchedulesOf`
  keeps its 100 ids.

## When a seller could sell (`sellingSpansOf`, 2026-12-27)

- **Read.** `SellersFacade.sellingSpansOf(context, sellerIds, from)`, up to 200 ids: the time since `from` in
  which the seller was approved and its store neither paused nor closed for days. For promotions' was-price
  rule only; contract only, no HTTP route, and never shown to a buyer, as a gap can be a suspension.
- **Sources.** `identity.sellerApprovedSpansOf` for the approval; `store_status_periods` for pauses and
  closings, each until it was ended; closed special days. Busy time and the hours outside a normal day do
  not count as a break. Dates are read in the zone approved now. While the Market's switch is off no
  break counts, also not one from a time when it was on.
- **Absent, so "not known":** no approved file or zone, an unknown zone, more than 200 pauses and closings since
  `from`. The others of the call are answered.
- **Special days are history now.** A save of the opening hours replaces the special days from the store's
  yesterday on and leaves older ones as they are. Those lost in saves before this change are not rebuilt: such a
  day counts as open, for at most one window. A closed day taken away on that same day counts as open too.

## Opening hours on the admin seller page (seller panel upgrade PR 1.7, 2026-12-25)

- **HTTP.** `GET /sellers/admin/:sellerId/store-hours` (`sellers.view-store-hours`, key
  `sellers.seller.view`, admins only): the switch, zone, week and Market week, special days ahead, status now,
  closing, and `pauses` of the last 30 days. A seller without an approved file is `file.not-found`.
- **Pauses** (`domain/store-pauses.ts`): the 30 days end now and count only time that has passed. `minutes` is
  clock time; `openMinutes` is the part inside opening hours, by today's week, because old weeks are not
  kept; a closing for days takes nothing off it. Busy time is not a pause. `more` says that the read stopped at its row limit and the totals are a minimum.
- **Panel.** The "Opening hours" card on Selling & delivery (`apps/admin/src/sellers/store-hours-card.tsx`), read
  only, on the store's clock, and shown with the switch off too, with a note. No card without an approved file.

## Status of the store: busy, paused, closed for days (ADR-0064; seller panel upgrade PR 1.1b, 2026-12-24)

- **HTTP.** `GET /sellers/store-status` (every member; decision 10) and, with
  `sellers.store-status.manage`, `POST /sellers/store-status/busy`, `/pause`, `/end`, `/closing/preview`
  and `/closing`. Each change answers the new status. `changesAt` says when to read again.
- **Busy and pause** run from now for `minutes`, or with `minutes: null` until `latestShortEnd`: the first
  opening on a later local date, at most `pauseMaxMinutes`. One takes the place of the other; the row it
  replaced stays as history. Both are refused while the store is closed (`store-status.closed-now`).
- **End** names the row that was shown. A row that passed or was replaced answers `conflict.stale`, so
  nobody ends a pause that a colleague has just set.
- **Closing** is local dates. From today it begins at once, ends a busy time or pause, and only its last
  date can change later; a planned one can be replaced. The limit counts closed special days beside it
  and, for a longer closing, its first day.
- **Confirmation.** The preview lists the open orders that touch the closed time and gives a
  `confirmation` over the dates, their references and the closing it replaces. A save whose list differs answers
  `store-status.orders-changed`. No order is cancelled. An order paid between the check and the commit
  is not in the list; it stays a normal order that the seller must handle.
- **Orders come from ordering** through the port `STORE_OPEN_ORDERS`, bound by `SellerStoreStatusModule`
  outside the module because ordering imports sellers. Not bound or failing: `sellers.unavailable`, and
  the store is not closed.
- **A save in the middle of a read.** One read of the hours is several statements. A special day without
  its periods is read again, only for the stores that need it, and after three tries that store alone is
  `unreadable`, so an open day never passes for a closed one and one damaged store never stops the others.
  The log says `sellers.store-hours.damaged` with the seller. The store's own pages answer
  `sellers.unavailable` until the row is repaired.
- **While the Market's switch is off** a save of the hours, a busy time, a pause and a closing answer
  `store-hours.switched-off` (409): nothing waits unseen for the day the switch goes on. End still works,
  so a status set before the switch went off can be ended.
- **What is public.** The closing message (claim check, content filter). The pause reason is for Mondapac:
  the panel's own answer and the audit hold it, `storeSchedulesOf` does not.
- **For the panel's control (PR 1.5).** The answer also has `enabled`, the Market's switch of store
  hours, and `openTimes`, the open time ahead as if no busy time or pause ran, up to the first stretch
  that ends after `latestShortEnd`. From these the panel says when buyers find the store open again.
- **Panel control (PR 1.5).** `apps/seller/src/store-status`: Taking orders, Busy, Paused and Closed for
  days, in the top bar of every page (a row of its own on phones) and on the Counter screen. While the
  switch is off, or cannot be read, the panel server draws nothing (`storeStatusShown`). Members
  without `sellers.store-status.manage` see the status only. One answer serves the whole tab: read
  again at `changesAt`, every minute while visible and on focus; after 3 minutes without an answer it
  is no longer shown. The texts say that orders the store already has keep their deadlines, and that
  only new orders get the busy minutes. The words buyers read are those of the store page (PR 1.6).
- **Audit.** `sellers.store-status.set` and `.ended`; the message is only counted, never copied. A status
  that runs out by itself writes nothing.

## The pickup address for the buyer (seller panel upgrade 0.2, 2026-12-24)

Owner decision of 2026-12-24: after payment the buyer of a pickup order sees the shop's full address.

- **Read.** `SellersFacade.buyerPickupAddress(context, { sellerId, sellerOrderId })`, access
  `sellers.buyer-pickup-address`: a signed-in customer only. It gives the operating address of the
  seller's **approved** revision and nothing else (no phone, no legal name). A pending change shows
  only after it is approved. It is the same decrypting read as `carrierPickup`.
- **Later.** FE-20261225-pickup-address-single-caller-guard and FE-20261225-pickup-address-card-retry.
- **Audit.** One `sellers.pickup-address.read-by-buyer` row per read, naming the customer, the seller,
  the revision and the seller order, never the address. When the row is refused nothing is returned.
- **Who may see it.** sellers does not know orders, so the caller must first find the seller order
  among the customer's own paid pickups. Ordering's `ViewPickupAddresses` is the only caller; its rules
  are in `docs/design/domain/ordering.md`.
- **Privacy.** The address may be a home. It is never in an event, a log, a mail, a cache or a model.

## Public openings of a store (ADR-0064; seller panel upgrade PR 1.6, 2026-12-24)

- **HTTP.** `GET /sellers/store-openings?sellerIds=a,b` (use case `sellers.store-openings`, anonymous, 1 to 20
  ids, `no-store`). Switch off: `{ enabled: false, stores: [] }`, and no schedule is read. A store that is not
  approved, or whose schedule cannot be read, is left out; a failed read of all is 503.
- **What it says.** The store's zone, status, `openNow`, `closesAt`, `opensAt`, `changesAt`, the busy minutes, the
  week, the special days of the next 28 days and the closed days. The first and last closed
  day are given ahead, so a buyer can plan; the store's message only once the closed days have begun. No reason, name of a member or audit data.
- **Orders for later.** `takesOrdersForLater` says of a paused store, or one closed for days, whether a buyer can
  order for after it opens: it offers Pickup, or a Scheduled delivery whose days ahead reach the opening day.
  Null for any other store, and when shipping cannot be read; the hours are still told. The port
  `LATER_ORDER_METHODS` is bound to shipping by `SellerStoreStatusModule`, and asked only when needed.
- **Cost.** `domain/store-opening.ts` walks 4 days, then 10, then 61 only when nothing was found, because the full
  60-day walk costs about 17 ms a store and most stores open within 4 days.
- The words a buyer reads are the site's: `docs/modules/storefront/storefront.md`, "Store hours for the buyer".

## The postcode check of the sell page (seller sign-up PR 1.3, 2026-12-25)

- `GET /sellers/onboarding-area?postcode=` (use case `sellers.onboarding-area`, rule `anonymous`) answers
  `{ answer }`: `open` in an area with seller onboarding on, `not-yet` elsewhere, `unknown` for text that
  is not a postcode of the Market's format. Areas that cannot be read are 503 `sellers.unavailable`,
  never "not yet". It uses the same line rule, format and area lookup as `my-file.save-address`.
- **Not a lock.** The address step and the submission decide. The answer does not depend on the sign-up
  switch: a closed Market shows no check, because it shows no form.
- The answer names no area. The postcode is not stored or logged by us; it is in the query string, so
  infrastructure logs must drop the query, as for `shipping/delivery-area`.
- Counted per origin (`default` class). A good answer is `public, max-age=60` with `Vary: x-market-id`; a
  refusal is `no-store`. The buyer site does not keep it in its page-read cache.
- Buyer site: `apps/web/src/sell/seller-area-check.tsx` under the heading of `/sell`. Postcode only; a suburb
  name is FE-20261225-sell-area-check-suburb. The benefit "You set your own delivery" was removed: in AU an
  admin sets a seller's delivery methods.

## The waiting list of closed areas (seller sign-up PR 1.4, 2026-12-26)

Under a "not yet" of the postcode check a visitor can leave an address and gets **one** mail when sellers are taken at
that postcode. Then the row goes. Table: data design 3.16. Security conditions: Hassan 6 of the journey's review.

- **Routes**, all rule `anonymous`, population customer, strict per-origin class `anonymous-identity`, `no-store`:
  `POST /sellers/area-waiting-list` (`{ email, postcode, consentVersion }`, answers `accepted` or `open`), and `/link`, `/confirm`,
  `/leave` with `{ token }`. The token is in the body and, on the site, in the URL fragment, so it reaches no log. Neither the address,
  the postcode nor the token is logged.
- **Nobody learns whether an address is known.** Every request makes a new unconfirmed row and one mail; a row that exists stays until
  the new one is confirmed. Over the cap of an address the answer is still `accepted`, and no mail goes out.
- **Caps** per 24 hours, counted in this order, each in its own unit: 10 a place, 3 a mailbox (`+tags` count together), 500 a Market (alert
  at 80%). Accepted (Hassan): on a day when the Market's 500 are used up, a mailbox with three requests that day gets `accepted` where
  another gets 429. That shows requests of the day, never who is on the list.
- **Confirming needs a press.** Mail scanners open links, so opening the page only reads. The token is `w1.<id>.<HMAC>`, always the same for a
  row and not stored; the Market is in the HMAC. The same link leaves the list. A link that is over, used up or invented answers `gone`.
- **What a person agreed to** is stored as a version (`AREA_WAITING_CONSENT_VERSIONS`). The words are `sell.waiting.consent` of the buyer
  site; its test pins the words to the version. They name no number of months, because the period is a setting.
- **The mail is found by a job, not by an event** (`sellers.notify-opened-areas`, every 10 minutes). The brief named an event of the switch. The
  job reads which waiting postcodes take sellers *now*, so it also covers a postcode added to an open area, a new area and seller sign-up
  that opens later. It sends only while the Market's seller sign-up is open, because the mail says "you can sign up".
- **Once.** A row is claimed (`mail_attempts`, `next_mail_at`) before its mail and deleted after it, 100 a run. A crash between the two can send a
  second mail 15 minutes later. A mail that fails is tried six times over about four days; then the row goes with an error log
  (`sellers.notify-opened-areas.given-up`).
- **Clean-up** `sellers.purge-area-waiting`, every hour: unconfirmed after 48 hours; confirmed after the months of the law rule
  `area-waiting-list` (ADR-0076; 12 to start with, 1 to 36), asked before each batch. A legal hold keeps the confirmed rows only from this
  clean-up: unconfirmed rows still go, a person can still leave, and the row still goes after its mail.
- **Admins see numbers, never addresses:** `GET sellers/admin/service-areas/switches` answers `waitingCount` for each area, as the areas are drawn now, and
  `waitingOutside` with the ten postcodes most people wait in outside every area. The window that turns an area's sign-up on says how many
  people get the mail.
- **Off** in a Market without `sellers.areaWaitingList`, and while the Market's seller sign-up is closed: no form, and a request answers
  503. The links of mails sent before go on working, so a person can always leave.
- The Privacy draft names the list (sections 2, 4 and 8). A change of the periods changes that text too.
- Not built: the same mail for a seller who signed up already and waits as `outside-service-area`
  (FE-20261226-area-open-mail-for-signed-up-sellers).

## The choice of activities is mandatory, and the reason of a rejection (seller sign-up PR 0.2, 2026-12-25)

- The draft part `activity` (the seller's own choice, `seller_activity_requests`) is mandatory for a first
  application: the setup page and the review page say "Missing", and a submission answers `file.incomplete`.
  An application already waiting is not touched and can be approved.
- Approving assigns what the seller asked for in the same step, when the reviewer's page showed exactly that
  set (`requestedActivities`); no extra code. Changing the set still asks for one. With no set the
  Approval line says so before the button is pressed, and the approval is refused.
- The setup page shows the Owner the reason of a rejection as plain text, from `identity/seller/status`. The
  page reads it for a rejected seller only; staff get no reason from the API. It is never logged.
- **Before deploy.** The list of business activities of every Market that takes sellers needs at least one
  active activity (admin panel, Business activities), or nobody of that Market can submit. Check:
  `SELECT market_id, count(*) FROM catalog.business_activities WHERE status = 'active' GROUP BY 1`.
- **Deploy order.** API and worker, then the panels: an older API refuses `requestedActivities` with 400. In
  between, the older admin panel approves as before (set the activities first). The migration only recomputes
  `draft_complete` and may run before the API; an older API node that saves a draft writes the old value,
  which the next save corrects.
- The data loaders (`scripts/ops-data`, `scripts/demo-seed`) create the activities first and choose one for
  each seller before they submit.

## The Australian Business Register adapter `abr` (seller sign-up PR 2.1, slice 4b, 2026-12-25)

- `infrastructure/register-lookups/abr.ts` asks ABN Lookup's JSON service by ABN: one GET to a host
  fixed in code, 5 s, 64 KiB, no redirect, no retry. The quotas are the existing ones of the caller.
- **Off by default.** AU names `abr` since Connections PR 2, but it asks only with both the switch "Check ABNs
  automatically" (Settings > Seller sign-up, setting `seller-register-lookup`, off until an admin turns it on) and a
  key (Settings > Connections, or `ABR_LOOKUP_GUID` while the panel has no row). Without either the Market behaves as
  with `none`. Both are read at each use, so neither needs a restart. Whoever turns the switch on also takes
  "The warning is not in use yet" out of the Seller terms (FE-20261226-seller-terms-gst-warning-line) and "not in use yet"
  out of the two help pages about the GST status.
- **Off does not forget.** With the switch off or the key taken away nothing new is asked, but a stored "not found" or
  "cancelled" still refuses the submission and the approval, also beside a manual "active", and both pages show it. An
  earlier "active" then only serves the GST comparison: a reviewer checks by hand. To clear a wrong negative, switch the check on and
  ask the register again, or the seller enters another number.
- An `active` answer now also tells `entityKind` (`individual` or `organisation`) and
  `indirectTaxRegisteredFrom`, for PR 2.2 (below) and the GST comparison.
- Only "No records found" (the text of the register's Exceptions page) means "not found", because
  that result is sticky. Another text, another number in the answer (a replaced ABN), a refused key,
  a missing field and any unknown shape are `unavailable`: a person checks.
- `sellers.register-lookup.abr-unavailable` logs a closed `failure` code; `key-refused` is an error
  and needs an operator. The request's address holds the key and is never logged.
- The fixtures are written, not recorded. What to try with a real key before AU is switched on:
  `docs/reviews/abr-abn-lookup-vendor-review.md`.

## Confirm the register name (ADR-0071 decision 3; seller sign-up PR 2.2, 2026-12-27)

- **Off by default.** The switch is Market configuration, `sellers.registerLookup.showRegisteredName`: AU `false`,
  missing means no. It is separate from the adapter and from the key. While it is off, or the Market has no key, the
  seller types the name as before and a reviewer checks by hand.
- **The key is asked on every request.** `MarketConfigRegisterLookupPolicy.settingsOf` asks `registerAccessKeyed` each
  time, so a key that is registered later works without a restart: its source is the port `CONNECTIONS` (ADR-0080)
  since Connections PR 2. Nothing else in `sellers` depends on when the key arrives.
- **Shown.** `my-file.save-identifier` answers `registerName` (name and kind of entity) for an active number, to the
  Seller Owner only, never in an acting-as session. A name the field would refuse (too long, a blocked word) is not
  shown. The name is stored nowhere at that point: `register_checks.shown_name_hash` keeps a keyed hash of it.
- **Confirmed.** `POST /sellers/my-file/register-name/confirm` carries the version of the file, never a name. The
  server asks the register again (the quotas of a save) and writes the name only if the number and the version are the
  ones it was shown for and the hash is of the same name. Another name is shown and asked again. The answer is stored
  for the new version, so the submission does not ask a third time.
- **Where the name came from** is a flag on the draft and on the submitted revision. It ends when the seller types
  another name, and the name itself goes when the number changes or is cleared. The reviewer reads "Filled from the
  register"; it is no proof of control, and no automatic approval may use it (domain design 7.3).
- **Deleting it.** `POST /sellers/admin/:sellerId/register-name/remove` (`sellers.seller-file.review` and `identity.seller-access.approve`) is for a notice
  of the register that it withdraws the data: the name goes from the draft and every revision, approved ones too; a
  waiting submission that holds it is withdrawn. A trigger lets only this change of a revision's content through.
  Audited as `sellers.register.name-removed`, without the name. An approved seller then has a blank business name
  until identity changes exist (FE-20261227-approved-seller-new-name-after-register-withdrawal).
- **Before the switch goes on:** every API and worker node runs this version. An older node that saves the general
  details or clears the number does not know the flag. `down.sql` forgets which names came from the register.
- **In the panel** the number is saved when the seller leaves its field (only where names are shown and no submission
  waits), because the question has to come before the name is typed.

## A reviewer asks the register again (seller sign-up PR 2.1b, 2026-12-25)

- `POST /sellers/admin/:sellerId/register-check` (`review-register-relookup`, key
  `sellers.seller-file.review`) asks the register for the number the file holds now, whatever the
  last answer. Only this or another number clears a "not found" or "cancelled"; a manual check
  does not.
- For every seller that is not approved, submitted or not: a negative also stops the submission.
- 30 calls per admin in 24 hours, then the Market's daily budget. A refused call records nothing.
- A register that cannot be reached leaves an earlier answer as it was; the try is still audited
  (`sellers.register.relookup-requested`: the answer and the state before and after, never a value).
- In the panel the button is in the register card of a waiting application, and in a card of its own
  (`register-now-card.tsx`) while nothing waits. It does not show in a Market without a lookup, so
  not in AU until its register is switched on.

## Whether two shops are one business (marketing plan PR 3.5, 2026-12-25)

`SELLERS_BUSINESS_MATCH_FACADE.sameBusiness` (use case `sellers.same-business`, rule `system`) compares
the keyed index of the business identifier in both approved revisions, for marketing's shop referral.
It answers `same`, `different` or `unknown` (a shop without an approved revision or an identifier).
Nothing is decrypted and the index does not leave the module. Revisions that were in force before count too.

`sameOwner` (use case `sellers.same-owner`, rule `system`; PR 3.6) opens the approved revisions of both shops
and compares the phone, the contact email and the addresses, loosely: a match only makes an admin look. The
answer leaves the module; what was opened is never returned, logged or audited.

## The GST question in the application (seller sign-up PR 0.3, ADR-0071 decision 4, 2026-12-25)

- The business step asks "Are you registered for GST?". One Save sends the answer when
  it changed (`PUT /sellers/my-file/tax-registration`, over the version the page shows) and then the shop's details.
  The answer is a draft part, so an application cannot be submitted without it. Rules: `docs/design/domain/sellers.md` 11.8.
- The first tax period is written by the approval, in the same unit, once. Its id is the revision's id.
- An application that waited before this PR has no answer: it can be approved, writes no period and flags
  the seller `tax-registration-missing`. The GST card of the seller page shows the missing answer and an admin records it there, which clears the flag.
- The reviewer sees the answer in the register card. A difference with the register holds the approval since tax PR 0.5 (below).
- The adviser topics and `tax.invoice.enabled` are not touched. What checkout does for a seller
  that is not registered is a separate decision.
- Deploy: the migration, then API and worker, then the panels. Between API and seller panel a seller without
  an answer cannot submit, so keep that gap short. After the last old API node is gone, or after an API
  rollback, check for approvals made by old code: approved onboarding revisions with
  `registered_for_indirect_tax IS NOT NULL` whose seller has no row in `sellers.tax_registration_periods`.
  A draft saved by an old node can miss from the "Incomplete" tab until its next save; it still cannot be submitted.
- The data loaders answer the question before they submit (`answerTaxRegistration`); a seller of a data set can
  carry `taxRegisteredFrom` (`YYYY-MM-DD`), otherwise it is not registered.

## Who is registered, for `tax` only (tax section PR 0.4, ADR-0073 decision 2.1, 2026-12-25)

`taxRegistrationOf` (contract file `seller-tax-registration.contract.ts`, token
`SELLER_TAX_REGISTRATION`) answers up to 100 sellers of the Market at an instant from
`tax_registration_periods`: registered or not with the period's id, or no period (also for an unknown
id or one of another Market). It is `anonymous`, because a guest's cart shows its included tax, and is
not reachable over HTTP. Only `tax` may import it; it is not on `SellersFacade` or a barrel.

## What the seller agrees to when sending the application (VER-11; seller sign-up PR 0.5b, 2026-12-25)

- **Three ticks on the review step.** The Seller terms, the licence statement and "These details are true."
  `GET /sellers/my-file/documents` answers the version of each; `POST /sellers/my-file/submit` takes the three
  versions the seller ticked (`{sellerTerms, licenceStatement, detailsStatement}`). A missing one is
  `validation.failed`, an old one `terms.outdated` with the document and its current version.
- **Order.** After the draft's own checks and before the register is asked, `legal` records both acceptances in
  its own unit; then the revision keeps their ids and the version of the details statement. An acceptance
  stays when a later step refuses; the next submission answers the same record.
- **Nobody can submit without published Seller terms** (`terms.unavailable`). A legal page needs a second admin to
  publish it. `ops-data` and `demo-seed` publish a text that says it is a sample.
- **Refusals count.** Like every refusal of a submission, `terms.outdated` and `terms.unavailable` use one of the
  day's five submissions.
- **The words.** The panel shows the whole source text of the published page, with the section titles of its
  layout. If it cannot draw a part of it, it offers no ticks and nobody can submit: keep pictures and modules
  other than text and questions out of the Seller terms. New words for the details statement need a new number (`domain/submission-agreement.ts`).
- **Older applications.** A revision from before has no agreement and can still be approved.
- **Shown to the reviewer** since PR 2.4b, see "The reviewer's page" below.
- **Deploy.** Publish the Seller terms, then migration, API and worker, then the seller panel at once: the panel
  from before cannot submit.

## Preparing the store before approval (ADR-0071 decision 2; seller sign-up PR 3.1a, 2026-12-25)

- **The contract.** `SellersFacade.draftingEligibility(context)` answers `approved`, `drafting` or `closed` for
  the acting seller only, and `closed` on any fault. Inside sellers the same rule is `draftingStandingOf`, which
  also says why it is closed: the refusal is the gate's own `access.seller-not-approved` or `access.denied`, and
  a read that failed is `sellers.unavailable`. It is not `sellingEligibility`, which does not change.
- **What it opens.** The opening hours (read, save), the Store profile page (read, save), the logo and the
  seller's own preview of it. A waiting seller may not send the banner, alone or inside the page's save. The
  About-only save, the image removal route, the claim terms, the history, the minimum order, the allergens
  and the store status keep `whenSellerNotApproved: 'deny'`.
- **The list.** `apps/api/test/contracts/drafting-use-cases.json` names every use case that asks the contract. A
  use case that starts or stops asking it fails `drafting-use-cases.contract.spec.ts`; each one is run in every
  state of the seller, on both Market fixtures, in `application/drafting/drafting-eligibility.spec.ts`. PR 3.1b and
  3.1c add their names to the same file and run their own use cases as pending, rejected and suspended in a
  spec of their own module. They ask through their own port, whose method is also called `draftingEligibility`:
  that name is what the contract test looks for in a use case.
- **The zone.** A waiting seller's hours are in the zone of the application it sent last (`ownZoneOf`). Every
  other reader uses the approved zone only, so these hours, the text and the logo reach nobody before the
  approval, and are simply there after it.
- **Open since 2026-12-27** in every Market whose purge is on (`sellers.applicationRetention.purge`, below): without it
  nothing would ever delete what a seller that is never approved saved. `SELLER_DRAFTING_BEFORE_APPROVAL=off` closes it on
  a stack without a release: a waiting seller then sees only two-step sign-in, and what it saved stays.
- **Requested activities.** `SellersFacade.requestedBusinessActivities(context)` answers the activities the acting
  seller asked for, the main one first (own resources only). Catalog's picker uses it while the seller drafts;
  nothing that submits or sells does.
- **Panel.** `/settings/store-hours` and `/settings/store-profile` open by address for a waiting seller when the
  API answers, else they go to the setup. The waiting page and the menu lead there (PR 3.2, below).

## The waiting page (seller sign-up PR 3.2, 2026-12-26)

Panel only: no API change, no migration.

- **Page.** `/account-setup` while the status is `awaiting-review`: the answer day, "Get ready while you wait" and "What you
  sent us" take the place of the steps. Every other status keeps the steps. Rules in `ux.md` 3.1b.
- **What is open.** The panel has no switch of its own (`apps/seller/src/server/prepare-store.ts`). It reads the hours, the store
  profile and the product options, and leaves out what the API refuses. So with
  drafting closed only two-step sign-in shows.
- **Menu and search.** A pending seller's menu shows Seller account, Products, Opening hours and Store profile, each
  only while open, also after a withdrawal or a request for changes. The answer of the store profile stands for the
  products too. These are two short reads on each page of a pending seller, none for any other seller. A read that
  fails or takes over 1.5 s hides its item; the waiting page then says that it could not check.

## The purge of abandoned applications (ADR-0071; seller sign-up PR 0.6b, 2026-12-26)

- **On in AU since 2026-12-27.** `sellers.purge-abandoned-files` runs every six hours in a Market that sets
  `sellers.applicationRetention.purge` to `true` in `config/markets`. How long is the law rule `seller-applications` on
  Settings > Rules (ADR-0076): 6 months unfinished and 12 months rejected to start with, counsel's answer of 2026-12-26. It
  is asked again before each seller, so a legal hold stops a run under way. Design: domain design 8.4, data design 10.
- **What it covers.** Everything `sellers` holds of a seller that was never approved: the application with every
  submission and changes request, checks, tax answer and evidence, hours, status, order alerts, store text and
  pictures, activities, the store address. Then, from the event: product drafts with photos, their prices, certificates
  and requests for a missing issuer with their files, the SKU and condition texts of deleted
  Offers, saved filters and column choices of lists, the accepted terms, and the accounts and keys in `identity`.
  The person can sign up again with the same address.
- **What it never touches.** A seller that is approved, suspended, waiting, being decided, unknown to `identity`,
  worked within the period, or has anything beyond a draft. The database refuses it too (data design 10.2).
- **What stays.** Data design 10.3.
- **Holds.** A hold on `seller-applications` stops all of it. While `tax-status-evidence` is on hold or cannot be read, an
  application with a GST evidence file stays, whole. Both are asked again before each seller. An upload that was never
  used for a change is no evidence yet: its own sweep deletes it after a day, also on hold.
  A hold stops the next seller, not one already marked as purged: the deletions in the other modules (products, prices,
  certificates, lists, terms, accounts) follow from the event and finish, so that no half of an application is left.
- **Emergency stop, without a release:** put `seller-applications` on legal hold (Settings > Rules).
  `SELLER_DRAFTING_BEFORE_APPROVAL=off` closes drafting only; the purge goes on.
- **Before the first release with `purge: true`, AU included, and before another Market:** migrate, then stop every older
  worker and API node before a new worker starts, unless they all run main of 2026-12-27 (`0cf94e27`) or later. An older node has no subscriber for
  the event: the application would be gone and its drafts, prices, certificates or accounts would stay.
- **A stack without a worker** purges nothing, so it keeps `SELLER_DRAFTING_BEFORE_APPROVAL=off`. `docker-compose.prod.yml` has a worker since 2026-12-31.
- **After the mark** `identity` gives the seller no invitation and no further application (R-7): both answer
  `seller.unknown` from the moment the file is deleted, before the access itself is erased. It asks through a port that
  `SellerPurgeMarkBindingModule` binds; when `sellers` cannot answer, nothing is given.
- **Accepted:** the gap of milliseconds between the purge asking `identity` for the last activity and its delete:
  an invitation, or one more application, that an admin records in between is lost with the file, and the
  owner may already have the mail (Hassan, PR 2652). Now that drafting is open to waiting sellers, a product draft, a price
  or a certificate saved in that gap is lost too. So is what `identity` writes when the purge commits between its question and its write. Accepted for the merge: the gap is short, only a never-approved seller silent for
  months is reached, and the same address can apply again.
- **Watch** `sellers.purge-abandoned-applications.access-not-erased` (an access that `identity` has not erased a day
  after the purge), `.seller-failed`, `.beyond-draft`, and `sellers.purged-access.not-erasable`.
- **A new table that names a seller** joins the purge in the same PR, or data design 10.3 says why it stays.
  `test/db/sellers-purge-abandoned.db-spec.ts` fails for a new table of `sellers`; in another module it only sees
  a table that its scenario fills.

## Reminders of an unfinished application (seller sign-up PR 4.1, 2026-12-30)

**Off everywhere.** The switch is `seller-application-reminders`, "Remind sellers automatically" on Settings › Seller sign-up. Table: data
design 3.17.

- **When.** 1, 3 and 7 days after the seller last worked on it (`last_changed_at`), at most three for one application, and never closer
  than those days are apart, so switching it on late sends nobody two at once. A file left alone for more than 30 days gets none. A
  save moves the days; it does not start the count again.
- **Who.** A file that was never submitted, of a seller whose access is `pending`, while sellers can sign up in the Market. Not when the
  address is outside every area that takes sellers: finishing would lead nowhere.
- **How.** The hourly job `sellers.remind-unfinished-applications` counts the reminder and records
  `sellers.application-reminder-due.v1` (the seller id, and whether the job counted it) in one unit. The mail handler reads everything again, so a seller who
  submitted or stopped them meanwhile gets nothing, and what the job counted is dropped once the switch is off. A reminder counted and then not mailed still counts: at most three, never more.
- **The mail** `sellers.application-reminder` has two states: `unfinished` with "step 3 of 4", as the panel numbers the steps, and
  `ready`. It holds nothing else of the file. The owner approved both texts (30 Dec 2026).
- **"Stop these reminders"** opens `/stop-reminders` of the seller panel, without a sign-in. The token `r1.<seller id>.<HMAC>` stands after the
  `#`, is never stored or logged, and can only stop the reminders of that application. A press stops them, not the opening (mail
  scanners open links). A link that is cut off or was never made is `link.rejected`; every link we made
  gets one answer. It has no end: the row goes with the file.
- **By hand.** `POST sellers/admin/:sellerId/reminder` (key `sellers.seller-file.review`, audited) sends the same mail, also while the switch
  is off. It is one of the three and at most one in 24 hours; after a stop there is none.
- **Release.** Migration, then API and worker, then both panels. The link of a mail needs the new seller panel, so switch it on last. Before
  that: real mail sending is on. Rolling back: switch it off first; the table stays
  (`down.sql` refuses once a reminder went out).

## Asking a seller for changes (ADR-0071 decision 1; seller sign-up PR 2.3, 2026-12-25)

- **What it is.** Design 11.10. A reviewer marks 1 to 11 parts of a waiting application instead of deciding it. The
  seller stays `pending` in `identity`, keeps the draft and the shop address, and submits again.
- **Deploy in two releases.** 1: migration, then every API and worker node, then both panels. 2: only when every node
  and both panels run release 1; API and worker, then the admin panel. A node older than release 1 cannot read a
  file with a request, and an older seller panel locks out a rejected seller who may still apply again. Rolling back release 2 is safe; rolling back release 1 is not, once a request exists.
- **Release 2 changes a meaning.** Every rejected seller is under "Not approved"; `mayApplyAgain` says who may
  submit again. "Changes needed" holds only sellers a reviewer asked, is read from the seller files and needs no
  `identity.seller-access.view`. Its count is in `counts`, no longer in `stateCounts`.
- **The button** is in the admin panel since PR 2.4b. It goes live only after the seller panel that shows the marks
  (PR 2.5): the mail says "sign in to see what to change".

## One more application past the limit (R-7; seller sign-up PR 2.3b, 2026-12-27)

- **What it is.** `POST identity/admin/sellers/:sellerId/allow-reapply` with a reason, key `identity.seller-access.approve`.
  Only for a rejected seller with no re-application left. The seller stays rejected; the owner is mailed and submits
  through the usual step. `mayApplyAgain` follows at once in the seller's file, the lists and the progress read.
- **One at a time.** `seller_access.extra_reapply` is a flag, so a second click, or a second admin, gets
  `seller-access.wrong-state` and never adds two. Every change of state ends it; an approval also resets the count.
- **The reason is for admins.** Sealed in `identity.reapply_allowances`, shown on Owner & security, never in the mail,
  the event, the audit row or a log.
- **The mail is `identity`'s** (ux.md 7, API needs 3): it knows the event and the owner's address. It is skipped when the
  seller applied again before it was sent.
- **The purge.** An allowance counts as activity, so a seller that was just given a chance is not purged.
- **Release.** Migration, API and worker, then the admin panel. Deploy the worker with the API: an older one has no
  subscription and sends no mail. Rolling back is safe; an open extra application is then ignored.

## The seller fixes only what was asked (ADR-0071 decision 1; seller sign-up PR 2.5, 2026-12-26)

- **`changed`.** Each entry of `changesRequested.changes` in `GET /sellers/my-file` says whether the draft now holds
  another value than the submission the reviewer looked at. It is the seller's own read only; the admin's has no such
  field. It opens the sealed revision of the seller's own file, and only while a request is open. When that revision
  cannot be read, `changed` is left out and `sellers.asked-parts-not-compared` is logged; the page still opens.
- **What it compares.** Draft against revision for the details, the addresses, the tax number and the time zone. The
  activities count as changed when they were sent after the request; the store address when the draft's one is no
  longer held by this seller. So those two still say "changed" when the seller goes back to the old value.
- **It decides nothing.** Sending again is allowed with nothing changed; the panel only names those parts.
- **Panel.** `src/setup/asked-changes.ts` maps a part to its step; `?fix=<part>` opens the step on the field. A part
  the panel does not know shows as "Another detail" with its note and no link. An API without `changed` shows the list without marks or a count.
- **Release.** API and worker, then the seller panel; no migration. After that the admin button (PR 2.4b) may go live.

## The reviewer's page: Ask for changes, the promised day, the agreement (seller sign-up PR 2.4b, 2026-12-26)

- **Ask for changes.** `apps/admin/src/sellers/ask-changes-form.tsx`, third button of the Decision card; `ux.md` F16. The
  card shows only for a `pending` submission: one sent back waits for the seller. The part `identifier` has no choice of reason.
- **The promised day.** `review.read` answers `reviewDueAt` and `answerLate` for a pending revision; the Sellers lists answer
  `answerLate` beside `reviewDueAt`, and the export has "Answer due" (UTC, like its other times). Late is always `isAnswerLate`.
- **A closed area** (`serviceAreaClosed`: the postcode's area takes no new sellers now) warns and blocks nothing. A postcode
  in no area still refuses the approval.
- **What the seller agreed to** (`agreement`) comes from `legal` under the reviewer's own key `legal.seller-acceptance.view`,
  which Onboarding and Compliance holds since version 10 of the role. States: `recorded`, `none` (older than the question),
  `hidden` (no key), `unavailable`, `missing`. `missing` is a fault: the revision names a record that is not there; it is
  logged as `sellers.review-read.agreement` and shown as critical. No state keeps the page from opening.
- **The Seller terms.** The page editor warns when the page holds a picture or a module the seller panel cannot draw, and the
  seller's terms dialog now has a section's "Show all" link.
- **Release:** API and worker (they seed the role), then the seller and admin panels; no migration. The panel works with an older API.

## The GST card of the admin seller page (ADR-0073; tax section PR 0.5, 2026-12-25)

- **Where.** Sellers > a seller > Business > GST: the periods with their source, the last ABN check, "Check ABN
  now", "Change status", "Fix" beside a period and "Confirm with evidence". Design: domain 11.11, data 3.7.
- **Who.** `sellers.tax-registration.view` and `.manage`, both protected: only a Platform Administrator has them.
  An application the register disagrees with therefore waits for a Platform Administrator, also when another role reviews it.
- **For later readers of a registration.** Ask `taxProfileOf` or the profile's `asOf`: both leave out replaced
  periods. A query of the table itself must say `replaced_at IS NULL`.
- **Settled.** `standingStateOf` answers `settled`, `differs` or `not-checked`. PR 0.6 (gates), 1.1 (the number of days
  as a setting) and 1.2 (monthly job) build on it. Nothing closes at the deadline yet.
- **The register.** Without a lookup key every answer says "Not checked". A manual register check of the reviewer does
  not settle the GST answer.
- **What the code covers.** The draft keeps the version of the standing and the time of the last register check. A
  check made after it answers `conflict.stale`, so nobody confirms away an answer they did not see.
- **Malware scanner.** Without one, no evidence can be uploaded, so nothing can be recorded, corrected or confirmed.
  That also holds for a local pilot.
- **Deploy.** Both migrations, then API and worker, then the admin panel. An older node cannot read a seller with a
  corrected period: make the first correction only when every node runs this version. A register check that an older
  node stores leaves the register's answer unknown until the next check. A roll back after a correction
  loses the changes and their evidence.
- **The seller's side** is PR 4.1 below: a report without effect. The evidence still comes by email and an admin records it.
- Tax section PR 1.1: the days of a new deadline come from the setting `tax-difference-days`, read before the unit; a
  stored deadline never moves, and an unreadable setting gives 0 days. While "Second admin required" is on, a draft
  and its change are refused with `tax.second-admin-no-step`. `GET sellers/admin/tax/readiness` counts the approved
  sellers without a settled answer (key `sellers.tax-registration.view`), counts only.

## The monthly check of the business number (tax section PR 1.2, ADR-0073 decision 3.3, 2026-12-27)

- **The job.** `sellers.recheck-registers`, every hour in every Market, asks the register again about approved sellers without an
  answer for `registerLookup.maxResultAgeDays` (30). It is slice 11 of the sellers design (domain 7.7), with a task list of its own in place of
  an admin flag. Without an adapter or its key it does nothing (`stopped: 'no-register'`), so AU does nothing today.
- **Spread and budget** (`domain/register-recheck.ts`). Each run takes an even part of the month's work. The job uses at most half of
  `marketDailyBudget` (Hassan, L7), counted from `register_check_log`, and every call also passes the Market's counter. A Market with more sellers
  than that share can cover logs `sellers.recheck-registers.budget-too-small`: raise the budget then.
- **No guess.** An unanswered call changes nothing and is tried again after 24 hours. Three in a row end the run. A register that answers without
  a GST status is "not checked", never a difference. The job writes to the check log as `job`, and to no audit log: no person acted.
- **One path for every check.** The job and the admin's "Check ABN now" both go through `askAboutTarget` (`register-relookup.ts`). A check
  that opens a difference for an approved seller writes `sellers.tax-registration-differs.v1` in the same unit, and
  `send-tax-difference-mail` tells the owner once, unless the difference is settled by then.
- **GST checks in the Inbox** is the Sellers list with `taxCheck=open` (`domain/tax-check.ts`, `PrismaTaxCheckReader`): a difference, or a
  business number the register calls cancelled or unknown (`not-active`, which has no deadline and no mail). Rows, filter, sort `tax-due`, counts
  and export columns need `sellers.tax-registration.view`; without it the row field is null and the filter is refused.
- **Order.** Never asked, then the oldest answer, then sellers that got no answer in this round, so a number the register never answers for does
  not take the turn of the others. A seller that cannot be asked (no readable number) is logged and passed over, and costs no call.
- **For the slice that lets an approved seller change its number:** the job asks about the number of the draft, equal to the approved one only while
  the draft is frozen. Switch it to the approved number there.
- **Only the number in force counts:** a mark or a standing of an earlier number is left out.
- **Release.** API and worker, then the admin panel. No migration. The mail's words need john's approval before AU gets its key.

## The four setup steps (ADR-0071; seller sign-up PR 1.5, 2026-12-26)

- **Screens:** `ux.md` 3.1b. The panel's steps are in `apps/seller/src/setup/steps.ts`; the API knows only the three
  that hold draft parts (`domain/setup-steps.ts`). A new draft part does not compile without a step in both.
- **The full page (2026-12-26):** `src/server/setup-frame.tsx` is the frame of the step pages, `src/setup/step-layout.tsx` the
  columns and the bar at the bottom, `step-states.ts` the one place that says what state a step is in (list of steps, phone
  bar and account page). The bar sets `--mp-savebar-offset` through `data-step-bar` (`packages/ui/src/styles.css`), so a
  focused field is never behind it. Pictures of every state: `apps/seller/test/asked-changes-shots`.
  After "Stay" in the leave question the progress bar at the top runs on for up to 15 seconds, as on every panel page
  (`FE-20261226-panel-progress-bar-after-stay`).
- **The version of the page.** `PUT my-file/general`, `/address`, `/slug`, `/identifier` and `/activities` take an optional
  `expectedVersion`; another version answers 409 `conflict.stale` and writes nothing. For the number it is checked
  before the register is asked. Without the field nothing is checked, so the data loaders and older pages keep working.
  A step sends its parts one after the other, each over the version the one before answered. After an answer that was
  lost on the way the panel reads the file first: one version on with what it sent is its own save.
- **Limit:** only the first choice of activities raises the version, so a later change of them in two tabs is not noticed
  (FE entry `FE-20261225-signup-activity-change-version`).
- **The store name** is saved with the whole general group, which needs a phone. A step that saves the group sends the
  other step's values back as the page read them; the version makes that safe.
- **Step times:** `step_*_completed_at` on `seller_files`, for the report of PR 4.2: when a save first completed the step.
  Never moved or cleared. For 4.2: count only files with `created_at` after the release was on every API node (older
  ones have NULL, or the time of a later refill), do not assume the order of the steps, and mind the purge of
  never-approved files (data design 10.1), which removes the sellers the report is about.
- **`claimWords`** in the form descriptors is a hint for the page. The slug save and the reviewer's flag decide.
- **Deploy:** the migration, API and worker, then the seller panel: an older API refuses `expectedVersion` as an unknown
  field. Rolling the panel back is safe.

## By when an application is answered (ADR-0071 decision 5; seller sign-up PR 2.4a, 2026-12-26)

- **The rule** is `domain/review-due-time.ts`: N business days in the Market's zone. The day of the submission does not
  count, and a submission from the cut-off on, on a business day, counts as one of the next calendar day. The due time is
  23:59:59 local time of the last day, so daylight saving never shifts the day.
- **Where the parts come from.** N is the admin setting `seller-application-answer-days` (1 to 10; Settings > Sellers >
  Seller sign-up), whose start value is `sellers.reviewAnswer.days` of the Market configuration. Weekdays and cut-off come from
  `sellers.reviewAnswer`, holidays from the Market's holiday list, all in configuration.
- **Stored once** as `review_due_at` of the revision, at submit. Nothing moves it: not a new setting, not a new holiday.
  A withdrawal, a request for changes or a decision ends it with the revision, and the next submission gets its own.
- **No promise when it cannot be kept.** When the setting cannot be read, or the count runs past the last holiday on the
  list, the submission succeeds with NULL and the log says `sellers.my-file-submit.no-answer-time`. Then no page and no mail
  names a day. **Add the holidays of the next year before the list ends**, or promises stop by themselves.
- **Shown** on the seller's home and in the receipt mail, in the zone of the store, which is named. The mail leaves the day
  out if it is already past when the mail is sent. Late is decided on the server's clock, once that whole day is over in
  the zone of the store (`isAnswerLate`), so a store ahead of the Market is not told "late" on the promised day.
- **The admin queue** of the super list sorts by the due time: soonest first with "no due time" at the top: those are
  older than the column, or nothing was promised, and must not be lost behind the others. The older cursor list keeps the order of submission.
- **A missed due time decides nothing.** The reminder to the reviewers (decision 5.4) is
  `FE-20261226-seller-answer-overdue-reminder`; the reviewer's page shows the due time (PR 2.4b).
- **Deploy:** the migration, API and worker, then the panels. Each panel also works with an older API.

## The address search of the setup (seller sign-up PR 1.6, 2026-12-26)

- **Screens:** `ux.md` 3.1b.
- **Since Connections PR 5b (2026-12-27) the API searches,** not the panel's server: `shipping/seller-address-search`
  (`docs/modules/shipping/address-search.md`: limits, what may be stored, the token). The panel asks it through the relay.
- **What may be stored:** a search answer may not be kept. A picked address is asked again as the storable answer, and
  only that one goes into the fields, if it is the same street and postcode.
- **The area line** is `GET sellers/onboarding-area` through the relay, without the session cookie.

## When a seller reached each setup step (seller sign-up PR 4.2, 2026-12-26)

`SELLER_SETUP_PROGRESS` (rule `system`, at most 100 ids) answers when a seller completed each setup step, sent the file for
the first time and was first approved. Only for reporting's sign-up funnel: ids and times, nothing of the file.

## Closed for buying until the GST status is settled (ADR-0073 decision 3; tax section PR 0.6, 2026-12-26)

- **What closes a seller.** `domain/buying-gate.ts`: no period in force (`no-answer`), an answer that the register never
  matched and no admin confirmed (`not-settled`), or a settled "not registered" while the adviser's topic is closed
  (`not-registered`).
- **What a later difference does** (decision 3.8) is the value `difference` of the law and tax rule `buying-gate` (ADR-0076): `warn` (the starting
  value of AU and ZZ: the lawyer's answer of 26 Dec 2026) or `close` (`difference-overdue` once the stored deadline has
  passed, where the switch is on). The days are the setting `tax-difference-days`. With `warn`,
  `GET sellers/own-buying-status` answers `warning` with `settleBy` and `overdue`, whether or not the switch is on, and
  Home shows it. With `close` the same answer says `closes`, and both panels name the closing. While the switch is off, a never-settled
  answer that differs is warned about too; a closed seller sees the reason of the closing instead. An answer that was never
  settled stays `not-settled`, also when the register differs.
- **Two answers.** `sellingEligibility` gives `eligible` (may sell now) and `approved` (the answer without the GST
  conditions). Read `eligible`. Only payouts and catalog's product preparation read `approved`:
  `test/contracts/seller-approved-readers.contract.spec.ts` lists every caller. Approval is not touched: a seller
  who is not registered is approved like everybody else (john, 25 Dec 2026).
- **The switch** is the value `gate` of the same rule; an admin changes both in Settings > Rules with a reason and a two-step
  code. What can close more sellers waits 72 hours, and the check of the change counts them (`closedWhen` of
  `GET sellers/admin/tax/readiness`). `sellers.taxRegistrationGate` of the Market file is only the starting value: missing
  means ON; AU and ZZ say off. Both values are read together through `BuyingGatePolicy.read`, outside any unit. It never throws: a fault
  answers the last good value of the process, else on and `warn`, with `fresh: false`, and then the sweep stores and tells nothing. While the switch
  is off nothing closes, the seller sees only the warning about a difference, and the admin's GST card and Tax settings say what the rule would do.
- **The topic.** `UNREGISTERED_SELLERS_TOPIC` is a port of `sellers`, bound at start by `SellerTaxTopicsModule` to the tax adviser's topic
  `unregistered-sellers` (tax section PR 1.7, docs/modules/tax/notes.md). Closed until an admin records the answer.
- **Faults.** A failed read of the gate gives a request `eligible: false` and keeps `approved`; a failed read of the topic alone
  counts as "not open", so registered sellers go on. Both write an error log (`sellers.buying-gate.*`). The system twin gets
  `sellers.unavailable` and retries.
- **Who needs only the approval** (payouts, product work) asks `sellingEligibility(context, ids, 'approved')`: the gate and its
  rule are not read, so a fault there never holds a payout. Jobs that need `eligible` get `sellers.unavailable` while
  the rule cannot be read.
- **The lists follow.** Job `sellers.sweep-buying-gate`, every 5 minutes per Market, compares each approved seller with
  `sellers.buying_gate_states` and sends `sellers.buying-gate-changed.v1` when it closed or opened; `search` then syncs its
  Offers. The table decides nothing: cart, checkout and the public reads ask live. The event names only the seller.
- **Who sees the reason.** The seller, on Home (`GET sellers/own-buying-status`), and an admin with
  `sellers.tax-registration.view`. Every member of the seller's team reads it, on purpose: whoever packs or prices has to know why
  no order comes, and whether a business is registered is public in the register. A buyer never does: the shop answers like any shop that cannot sell.
- **Before the switch goes on in a Market:** the topic `unregistered-sellers` open (else every seller who is not registered closes), the register
  key or an admin's confirmation for every seller (Tax settings counts who would close), the wording of the notice approved by
  john, FE-20261226-buying-closed-mail, and the data of `scripts/ops-data` and `scripts/demo-seed`: their sellers have an
  answer that nobody settled, so an admin confirms it with evidence first. FE-20261226-buying-gate-no-number for a Market
  where a business number is optional. FE-20261226-buying-gate-quick-reopen: a seller settled between two sweeps can stay out
  of the lists until the six-hourly rebuild. A closed shop also holds referral rewards for an admin's review
  (`SHOP_NOT_SELLING`) and gets no first-days mails (FE-20261226-buying-closed-first-days-mail).
- **Release.** The migration first (the sweep reads its table even while the switch is off), then API and worker, then both panels; the switch goes on only when
  every node and both panels run decision 3.8. The words of the warning are approved by john (26 Dec 2026); no switch holds them back. A local Market copy
  under `.local/` is written again when the API starts; a copy made by hand that lacks the setting has the rule ON.

## New Seller terms (lawyer's answer 10, 2026-12-27)

- **The rule** `seller-terms-acceptance` (ADR-0076; `not-asked`, `remind-only` or `stop-sales`, 30 days, a reminder 7 days before) says
  what a new version of the Seller terms asks of approved sellers. It starts as `not-asked` in every Market: a release asks and stops nobody.
- **The request** is a row of `sellers.terms_requests`, one open per seller (unique index). What the seller was told (version, day, zone)
  never changes; only the stamps of the reminder, the stop and the end do. `due_at` is the start of the day after the last day, in the
  seller's zone. Rules in `domain/terms-request.ts`.
- **The job** `sellers.ask-seller-terms`, every 15 minutes per Market, compares every approved seller with what `legal` knows of the published
  version. It tells at most 500 sellers a run; the rest wait, and their days start when they are asked. Each telling is
  `sellers.terms-notice-due.v1` in the unit of its stamp; `sellers.send-terms-mail` writes the mail to the owner from the state at that moment.
- **The stop is read live.** `sellingEligibility` compares `due_at` with the clock and the rule (reason `terms-not-accepted`), so a milder
  rule or an acceptance opens the seller at once, without the job. It does not depend on the switch of the GST gate. `approved` stays
  true, so payouts and orders go on. The sweep of the buying gate tells `search`.
- **Only a seller that was told is stopped.** The mail that asks stamps `told_at` in the unit that marks its delivery; without it nothing
  reminds or stops, and after two days the seller is asked again with all its days. A mail that would leave on a later day than the request
  (in the seller's zone) is not sent, because the days would be short: the same second request follows. The admin's card says so. An approved seller without
  an owner to mail is never stopped, and leaves one closed row every two days.
- **A newer version** replaces an open request with fresh days, but a request that already stopped the seller hands its past `due_at` on.
- **Faults.** The rule cannot be read: a request of a buyer does not stop anybody (logged), the system twin gets `sellers.unavailable`, and
  the job fails and changes nothing. No published page: open requests are closed.
- **Who accepts:** the Seller Owner only (`legal.seller-terms.accept`), at Settings > Seller terms. Every member sees the notice on Home.
- **Terms the panel cannot draw** (a picture) let nobody accept, while the days run: the page editor warns, but nothing refuses to publish them
  (`FE-20261227-seller-terms-refuse-unreadable`). Settle it before `stop-sales`.
- **Watch the log** `sellers.buying-gate.terms-rule-failed`: while it lasts, stopped sellers sell to buyers again.
- **Before the rule asks anybody:** john approves the mails (`sellers.seller-terms.*`). Before `stop-sales`: publish the Seller terms without
  "The stop of sales is not in use yet." (section 12 of the seed), and let sellers accept that version.
- **Release.** Migration, API and worker on every node, then both panels.

## Sellers without a payout account (lawyer's answer 8, Seller terms section 3, 2026-12-30)

- **The rule** `seller-payout-account` (ADR-0076; `nothing`, `remind-only` or `stop-sales`; stop after 30 days, a reminder 7 days before, review
  after 60) starts as `nothing` in every Market: a release writes to nobody, stops nobody and holds nothing. The terms promise 30 and 60 days, so
  the rule takes no fewer; and they promise to pay from day 90, so no review is planned, and no hold placed, from day 90 after the first paid order
  (`review_at` is null for a seller found too late).
- **The case** is a row of `sellers.payout_account_cases`, one open per seller. What the seller was told (`due_at`, `review_at`, zone) never
  changes. Rules in `domain/payout-account-case.ts`.
- **The days** count from the first paid seller order that was not cancelled (`ordering.firstPaidOrders`). A seller found more than 48 hours after it
  (the rule was switched on, or a working account was lost) gets all its days from the opening of the case. A seller that could not be told (no owner, or an address that refuses mail) is asked
  again after a week with fresh days.
- **Who has no account** says `payments.accountStandings` from its stored state, without a Stripe call: `present` (enabled, also in the waiting time after
  a bank change), `checking` (nothing for the seller to do: no mail, no stop, no review), `missing`. Sellers cannot import payments or ordering, so
  `SellerPayoutAccountModule` binds the reader at start.
- **The job** `sellers.follow-payout-accounts`, every 15 minutes per Market, tells at most 500 sellers a run. Each telling is
  `sellers.payout-account-notice-due.v1` (`asked`, `reminder`, `stopped`, `review`) in the unit of its stamp. The owner's mail says what is true when it
  leaves. A read that fails ends the run and changes nothing.
- **The stop is read live** by `sellingEligibility` from the open case and the rule (reason `no-payout-account`), only for a seller that was told
  (`told_at`). When Stripe asks for more after a check and the days are over, `stopped` is told again. A milder rule opens at once; an account that became ready opens when the job closes the case. `approved` stays true.
- **The review:** commission-payouts asks `payoutAccountReviewOpen` (the event may be late), then places a system hold `admin-review` on the whole seller, once per case. Only an admin releases it, on Held money. It does
  not end with the case or at day 90, so a person has to release it by then to keep the promise of the terms (FE-20261230-payout-review-hold-day-90).
- **Watch the log** `sellers.buying-gate.payout-account-rule-failed`: while it lasts, stopped sellers sell to buyers again.
- **Before `stop-sales`:** publish the Seller terms without "The stop of sales after 30 days and the review after 60 days are not in use yet." (section 3
  of the seed; the sentence stays there while the rule is off, because it is true until then), and have real mail switched on.
- john approved the words of the four mails (30 Dec 2026).
- **Release.** Migration, API and worker on every node, then both panels.

## The seller reports a change of its GST status (tax section PR 4.1, ADR-0073 decision 2.6, 2026-12-27)

- **Page.** Seller panel, Settings, GST status (`/settings/gst`): the answer in force, its state, and one report. Seller Owner only
  (`sellers.business-identity.edit`), approved sellers only. `GET sellers/own-tax-registration`, `POST .../report`, `POST .../report/withdraw`.
- **No effect by itself.** `sellers.tax_reports` holds what the seller said. It takes effect in two ways only: a register answer that says the same
  (`applyMatchedReport`, on the seller's own request, "Check ABN now" and the monthly job alike), or an admin's change with evidence.
- **Never back-dated by the register.** A match starts the period now, whatever day the seller gave: an earlier day touches orders that were
  placed, which is an admin's decision (2.7). Until an admin records it, the GST card keeps showing the earlier day ("Fix start date"); it is not
  in GST checks (FE-20261227-tax-earlier-start-in-checks). A seller approved without an answer gets its first period from an admin only (2.6).
- **How a report ends.** `matched`, `recorded` (an admin recorded the same answer), `turned-down` (a reason from a closed list, or `other-status`
  when an admin recorded another answer), `withdrawn`. An admin's draft names the open report the page showed (`reportId`); another one is `conflict.stale`, and one sent after the draft stays open. A newer report never hides a matched one whose earlier day waits for an admin. Turning down changes no money, so it asks for no two-step code.
- **Limits.** One open report (unique partial index), three in 24 hours, and one register call inside the Market's daily budget. The report is
  stored before the call and stands whatever becomes of it.
- **GST checks** has the problem `reported`: after `not-active`, before `differs`.
- **Audit.** `sellers.tax-report.sent` and `.closed`: ids, the answer and the outcome, never a number or a text.
- **Not here.** Attaching the document (FE-20261227-tax-report-document) and a message about the outcome (FE-20261227-tax-report-outcome-mail).
- **Release.** Migration, then API and worker, then both panels.

## The highest minimum order is an admin setting (commission, payouts and money settings PR 7, 26 Dec 2026)

- `sellers.minimumOrderMax` of the Market file is the starting value. An admin changes it under Settings, Delivery rules
  (`sellers/admin/minimum-order-limit`); raising waits 72 hours. Mechanism: ADR-0078. Tables `sellers.limit_versions` and
  `sellers.limit_locks`; hard bounds in `domain/minimum-order.ts` and in a CHECK.
- Seeing it needs `sellers.seller.view`; changing it needs the protected key `sellers.minimum-order-limit.manage`.
- A seller's saved minimum above a lowered limit stays and keeps working; the limit is checked when a seller saves one.

## The business number before a payout (accounting 1.7, 2026-12-27)

- `SELLER_BUSINESS_RECHECK.businessRechecksOf` (rule `system`, only for the payout run) reads the stored register answers
  about the number of the APPROVED revision; it asks the register nothing. Rules: `domain/business-recheck.ts`.
- An "active" answer counts for two rounds of the monthly check, 60 days at most, so a seller is not held on the days
  the monthly check needs to get round. A definite negative counts at any age until a later "active".
- `no-register` when the Market has no register; the payout side decides what that means.
