# settings: admin-editable Market settings, package 1 (the store and List paging)

Speed mode (CLAUDE.md): no G1/G2 or design document. This note records the owner's decisions
(project thread, 1 Nov 2026) and what the code does. The decision is ADR-0042 (it builds the
store of ADR-0026).

## Owner decisions (binding)

- S1 One shared store for platform-level, admin-editable Market settings, in the `settings`
  schema, owned by this module (a permission key must start with a module name, so the store needs
  a module). A new setting of this kind is a definition in `domain/definitions.ts`, not a new table.
- S2 The settings other modules already keep (`reviews`, `wallet`, `promotions`, ...) are not
  changed. Moving one is its own owner-approved PR, one setting at a time (ADR-0042 decision 6).
- S3 The first setting is `list-paging`: how every list in both panels pages. `pages` (page numbers
  with the total) is the default, `prev-next` (Previous and Next) the other value. If the store
  cannot be read, readers get `prev-next` (the safe value). The page-number mode stops at row
  10,000 and falls back to Previous and Next (design, Lists and Orders).

## What the code does

- `settings.market_settings` holds the current value of a setting per Market (value, version,
  stamps; no delete). `settings.market_setting_history` is insert-only: one row per change (who,
  when, before, after). A trigger refuses UPDATE, DELETE and TRUNCATE on the history and DELETE and
  TRUNCATE on the settings.
- Routes: `GET /settings/admin/market-settings` and `PUT /settings/admin/market-settings` (admin;
  keys `settings.list-paging.view` and `.manage`, not protected), `GET /settings/admin/list-paging`
  and `GET /settings/seller/list-paging` (any signed-in panel user).
- A change checks the version the admin saw (a stale edit is 409 `settings.conflict`), is refused in
  an acting-as session, writes the value and the history row in one unit, and is audited as
  `settings.market-setting.changed` (value and version only). Asking for the value in force changes
  nothing.
- Not here yet: the Settings › Lists admin page, the panels reading the mode, the registry-driven
  settings search, the `platform.market-setting.changed.v1` outbox event and the senior-admin mail
  of ADR-0026 decision 10 (List paging is not a protected setting).

## Cart mode (package B1)

- Second setting in the same store: code `cart-mode`, values `multi-store` (default) and
  `single-store`, per Market. No migration: the tables already take any code and value.
- Routes: `GET /settings/admin/cart-mode` and `PUT /settings/admin/cart-mode` (body `value` and
  `expectedVersion`; the route fixes the code). Keys `settings.cart-mode.view` and `.manage`, not
  protected. The view key is in the Viewer role seed (version 32, as the role-seed contract
  requires for every unprotected `.view` key); the manage key is not a viewer key.
- Safe value when the store cannot be read: `multi-store` (today's behaviour). This package only
  stores and reads the choice; the cart (B2) and ordering (B3) read it through their own ports.

## Review in System requests (Admin Inbox)

- Every change of a setting here opens a review in Admin Inbox › System requests when the Market
  reviews area `marketplace` (off by default): the change still goes live at once, the body takes
  an optional `note` (1 to 500 characters, required only while the area is reviewed, else a 400 on
  `note` and nothing is saved), and the answer adds `request: {id, number}` (null when nothing was
  opened). Every setting view carries `review: {reviewed, risk}`.
- A rejected or withdrawn request restores the value before through `SettingsReverter` (kind
  `settings.market-setting`), only while the setting still holds the value after; it is a new
  version with its history and audit row and opens no new review.
- The AI writer's switch is reviewed at high risk (one at a time, with the reviewer's step-up,
  never bulk-approved), and a revert never switches the writer back on: it answers
  `not-permitted` (403 `system-requests.revert-not-permitted`) and the "off" stands until an admin
  with `settings.ai.manage` switches it on (ADR-0019 R8).
- The writer's model tier setting (`ai-description-writer-tier`) went in AI Gateway G4d1: the
  writer's models are the Market's `ai-models-write` list. Its stored rows stay (ADR-0026
  decision 4), no view, change or read sees them, and a review of an old change reverts as `gone`.
- By design a revert needs the area's review key, not the setting's own manage key (maker-checker:
  the reviewer undoes, they do not set a new value). It compares values, not versions: a change
  and its undo made while the area was off leave no request, and a later revert restores over them.
- The admin panel sends no `note` yet; keep area `marketplace` off in a Market until the panel's
  save dialog asks for one (frontend package), or every save there answers 400 on `note`.

## Offer review policy (risk-based Offer approval, ADR-0051)

- Six settings on one page, Settings › Catalogue › Offer review: `offer-review-mode`
  (`risk-based` default, `all` safe, `off`), `offer-review-probation-offers` (10, 0 to 100, safe 100),
  `offer-review-reference-sellers` (3, 2 to 20, safe 20), `offer-review-price-band` (50 %, 5 to 200,
  safe 5), `offer-review-sampling` (5 %, 0 to 100, safe 100) and `offer-review-certificate-badges`
  (`review` default and safe, `automatic`).
- The four numbers are the store's first whole-number settings: stored as decimal text, checked
  against bounds, audited by `settings.market-setting.number-changed` with integer values.
- `GET` and `PUT settings/admin/offer-review`; the write takes `changes: [{code, value,
expectedVersion}]`, each code once, all or nothing (every version checked before any write). Each
  change keeps its own history row, audit row and review request.
- Keys `settings.offer-review.view` (Viewer role, seed 37) and `.manage` (protected, second
  factor). Reviewed at high risk where area `marketplace` is reviewed. A stored value outside the
  definition is read as the safe value and logged (every setting, not only these).
- Nothing reads them yet: catalog's referral policy (next slice) reads them through the facade.

## Offer review queue alert limits (risk-based Offer approval, slice 8)

- Two more whole-number settings on the same page (Settings › Catalogue › Offer review, section
  "Queue alert"): `offer-review-backlog-count` (50, 1 to 10000) and `offer-review-backlog-hours`
  (24, 1 to 720, business hours). Both are strict ("more than"). Safe value on an unreadable store:
  the launch value (the alert job skips a run it cannot read the queue for, so a safe value never
  raises an alert of its own).
- `SettingsFacade.offerQueueBacklogLimits(context)` hands both to notifications' worker job; rule
  `system` (use case `settings.read-offer-queue-backlog-limits`).

## Monthly revenue target (dashboards v2, phase 2)

- Eleventh setting in the same store, the first whose value is an amount: code
  `monthly-revenue-target`, value `none` (default and safe value) or `<ISO 4217>:<minor units>`
  (for example `AUD:24000000`, at most 15 digits, above zero). A definition may now carry a
  `pattern` besides its list of values: `acceptedValue` takes a value that matches it, so the
  change, the revert and the stored-value check of a read accept it.
  No migration: the value column takes 1 to 64 characters.
- Routes: `GET` and `PUT settings/admin/monthly-revenue-target`; the body is
  `{target: {amount, currency} | null, expectedVersion, note?}` and the currency must be the
  Market's (`validation.failed` on `target.currency` otherwise). Keys
  `settings.monthly-revenue-target.view` (in the Viewer role, seed version 38) and `.manage`, both
  unprotected.
- Audited as `settings.monthly-revenue-target.changed` with the target before and after as money
  (the enum action `settings.market-setting.changed` cannot hold an amount); both fields are on the
  audit money allow-list.
- Read by reporting through `SettingsFacade.monthlyRevenueTarget` (use case
  `settings.read-monthly-revenue-target`, the view key). An unreadable store is
  `access.unavailable`, never "no target".
- Review (Hassan L2, accepted): where the Market reviews area `marketplace`, the System requests row
  of a change shows the target before and after to every reviewer of that area, also one without
  `settings.monthly-revenue-target.view`; the other settings are reviewed the same way.

## Order acceptance (seller accept flow, phase 2)

- Ten settings on one page, Settings › Orders › Order acceptance (owner decisions of 30 Nov
  2026; they replace the Market configuration block `ordering.acceptance`): `order-acceptance-mode`
  ("Order acceptance: Manual / Automatic", `manual` default), `order-acceptance-fast-minutes` (30,
  5 to 1440; Instant and Same day), `order-acceptance-business-minutes` (120, 15 to 2880; Scheduled
  and Pickup, counted inside business hours), `order-acceptance-business-days` (`1,2,3,4,5,6`,
  ascending distinct ISO weekdays), `order-acceptance-opens` and `-closes` (`09:00`, `18:00`, local
  `HH:MM` in the seller's zone; opens must be before closes, counting the stored value of the one
  not changed), `order-ready-grace-hours` (24, 1 to 168), the late-acceptance targets for
  seller health, `order-acceptance-fast-target-minutes` (10, 1 to 1440) and
  `order-acceptance-business-target-minutes` (60, 1 to 2880, business minutes), and
  `order-acceptance-reminder-minutes` (10, 0 to 1439, 0 = off: minutes before the acceptance
  deadline an unanswered order's seller is reminded once; must be shorter than both acceptance
  times, checked in the change's unit with the stored value of the ones not changed, issue
  `reminder-after-deadline`). A target may not be longer than its acceptance time
  (`target-within-time`, checked like the hours, under the page lock); a stored one that is
  longer is read as the acceptance time.
- The hours check runs in the change's unit, after the transaction advisory lock of the page
  (named statement `settings.lock-page`, class 1708, page `order-acceptance` only): two admins
  saving the opening and the closing time at once run one after the other, and the second checks
  what the first committed, so the stored hours never cross (a crossed pair would make `ordering`
  retry every payment confirmation until fixed).
- Audit (fix of 6 Dec 2026): the mode is a `settings.market-setting.changed` row (`manual` is one
  of its values), the six whole numbers `settings.market-setting.number-changed` rows, the days
  `settings.order-acceptance-business-days.changed` (ISO weekdays as a list of numbers) and the
  opening and closing times `settings.order-acceptance-hours.changed` (minutes after midnight), so
  no stored text reaches the row. Before this fix none of the ten was in its action's target list,
  and the audit writer refused every save of the page. The guard
  `settings-audit-targets.spec.ts` builds the audit entry of every setting definition and checks it
  the way the writer does: a new setting missing from its action's list fails there.
- `GET` and `PUT settings/admin/order-acceptance`, the same `changes` list as Offer review. Keys
  `settings.order-acceptance.view` (Viewer role, seed 40) and `.manage` (protected); every change
  spends a fresh two-step code (`settings.order-acceptance.change`).
- `order-acceptance-store-hours` (`off`, `on`; default off; ADR-0064 decision 10, seller panel upgrade
  PR 1.2): orders follow each store's own opening hours and status instead of the business hours. It goes
  on only when every API and worker node runs the release that closed the last conditions
  (`docs/modules/ordering/notes.md`, "Deadlines by the store's own hours"), and it was tried on the real API: the page asks before the save. A revert never switches it on. The
  facade answers it as `storeHoursEnabled`.
- The limits of stores' hours and status (PR 1.7), on the same page and routes: `store-hours-pause-max-hours`,
  `store-hours-busy-steps` (ascending minutes, comma-separated), `store-hours-closed-days-max`,
  `store-hours-pickup-days-ahead`, `store-hours-periods-per-day`, `store-hours-special-days`. Their initial value is
  `sellers.storeHours` of the Market file. Special days times periods a day is at most 256, the rows one
  audit entry holds (`too-many-special-periods`). `SettingsFacade.storeHoursLimits(context)` hands them to
  `sellers` and `ordering`, strict: null when a value cannot be read.
- `SettingsFacade.orderAcceptance(context)` hands all eleven to `ordering` (use case
  `settings.read-order-acceptance`, rule `system`, for the payment confirmation and the deadline
  jobs; its twin `settings.read-public-order-acceptance`, rule `anonymous`, for checkout and its
  delivery options read as the buyer: the Market's acceptance timings are public). It is strict: an unreadable store or a stored value outside its definition answers
  null, never the safe value, so the payment confirmation retries and the deadline jobs cancel
  nothing (they keep the waiting deadlines ahead and tell the admins). Automatic means one process: the order is accepted at payment and goes on as if the seller
  had accepted it.
- Checkout under Manual (owner decisions of 30 Nov 2026): Instant and Same day are not offered
  outside the business hours in the seller's zone, and a Scheduled window may not start before the
  whole business acceptance time counted from now has passed (`earliestWindowStart` in
  `POST orders/delivery-quotes`). Placing the order checks both again
  (`ordering.delivery-method-unavailable`).
- Admin panel page Settings › Orders › Order acceptance (`apps/admin/src/order-acceptance`): mode, the two times, the two targets, a checkbox per business day, opening and closing time, the ready grace; checked on the page first (bounds, at least one day, opens before closes, targets within their times), then by the API.

## Order alerts and Admin alerts (panel sound, phase 1)

What the pages do and how the levels combine: `docs/modules/notifications/panel-sound.md`.

- Twelve settings on two pages. Order alerts: `order-alerts-tone` (`rising`, `bell`, `phone`),
  `-volume` (`normal`, `loud`, `maximum`), `-repeat`, `-first-seconds` (10) and `-later-seconds`
  (30, both 5 to 30), `-silence-minutes` (5, 1 to 15), `-outside-hours` (off), `-seller-off`
  (on: a seller may turn the sound off), `-counter-screen` (on: shops may open the Counter screen) and
  `-phone-notifications` (off; Web Push, `docs/modules/notifications/web-push.md`).
  Admin alerts: `admin-alerts-urgent` (the kinds that ring by
  default, codes from a closed list) and `admin-alerts-rings` (3, 1 to 5).
- `GET` and `PUT settings/admin/order-alerts` and `settings/admin/admin-alerts`, each with
  `/history`, the same `changes` list and history as the other pages. Keys `settings.order-alerts.*`
  and `settings.admin-alerts.*`. No two-step code: nothing here moves money or access.
- `GET settings/admin/admin-alerts/in-force` (`settings.read-admin-alerts`) answers any signed-in
  admin the two values their own panel rings by.
- `SettingsFacade.orderAlerts(context)` (`settings.read-order-alerts`) hands the nine to `sellers`
  and `ordering`. An unreadable store answers the launch settings: a shop must ring.
- The kinds an admin may mark urgent are written in `settings` and in the admin panel;
  `apps/api/test/admin-alert-kinds.spec.ts` fails when `notifications` has a kind they do not know.

## Offer review emergency stop (R0, risk-based Offer approval slice 2b)

`offer-review-emergency-stop` (`off`/`on`, default and safe value `off`) is a Market setting with
its own protected permission `settings.offer-review.emergency-stop` (Platform Administrator, or a
senior custom role; admin second factor). It is not part of the Offer review page's list, so the
`settings.offer-review.manage` save can never switch it. `PUT settings/admin/offer-review/emergency-stop`
takes `value`, `expectedVersion` and a `note` that is always required (1 to 500 characters); the
change is live at once, audited as `settings.market-setting.changed` and reviewed at high risk
afterwards where the area is reviewed. Nothing switches it off by itself, and a rejected or
withdrawn review never switches it off either: that revert answers `not-permitted`, so only a
holder of the stop's own key turns it off (a rejected "off" is restored to on).
So a review request that switched the stop on cannot be rejected or withdrawn: the Reject answers
`403 system-requests.revert-not-permitted` and the request stays open until it is approved or
superseded; the admin turns the stop off on its own page instead (Hassan L1; hiding Reject
beforehand is FE-20261125-offer-review-stop-reject-hint).
Both Offer review saves need a fresh two-step code of the admin, spent in the change's unit
(settings step-up actions, admin audience, locked): `settings.offer-review-emergency-stop.change`
for the stop and `settings.offer-review.change` for the Offer review page; without one the route
answers `403 second-factor.required` with `details.actionKey` and the panel asks for the code.
`GET settings/admin/offer-review/emergency-stop` (rule own-resources, admins only) answers `on`,
the version, when it was last switched and the display name of who switched it (identity
`changeActors`); the admin shell shows a critical banner on every page while it is on.
`SettingsFacade.offerReviewPolicy` carries `emergencyStop`; the catalog policy adds the
`emergency-stop` reason to every new Offer while it is on, whatever the mode. Deferred:
FE-20261125-offer-review-stop-reminder, -stop-scopes, -stop-recent-sampling.

## Buyer chat caps (AI Gateway G4d2): a data move into this store

- `ai-cap-buyer-chat-day` and `ai-cap-buyer-chat-month` (US micro-dollars or `none`, defaults
  10000000 and 200000000) hold the buyer assistant's spend caps, which lived in
  `assistant.settings` before. The platform migration `20261126030000_ai_gateway_buyer_chat_caps`
  wrote rows into `settings.market_settings` and `settings.market_setting_history` (version 1, no
  previous value, no note, the admin and time of the Market's latest assistant version) for each
  Market whose assistant caps differed from the defaults (cents x 10000). This is the one time
  rows of this store were written by a migration, not by a use case; a Market on the defaults got
  no row.
- Rollback: the migration's `down.sql` (one transaction) first carries a gateway cap stricter
  than the assistant's latest value back as a new assistant settings version (floor of
  micro-dollars / 10000 cents, at least the column's minimum of 100 cents), then deletes every row
  and history row of the two codes, so a looser cap saved on the AI Gateway page after the
  migration is lost and the assistant's value is in force again. It briefly disables the
  insert-only delete triggers for that and switches them on again.
- A revert of a rejected review can leave the day cap above the month cap (the page refuses it,
  a revert is never blocked); the gateway enforces both lines independently on every call.

## AI capability switches, history and panel revert (AI Gateway G4d3)

Three more choice settings, `ai-capability-assistant-buyer-chat`,
`ai-capability-catalog-description-writer-seller` and
`ai-capability-catalog-description-writer-admin` (`off|on`, default `on`, safe value `off`), are
read by the gateway through `SettingsAiGatewayControls` as `capabilities` and changed with `PUT
settings/admin/ai-gateway/capabilities` (switching on spends `settings.ai-capability.resume`).
`ChangeAiSetting` (the writer's module switch) spends the same action for off to on, through the
optional step-up rule `changeSetting` now takes. The repository gained `history(market, code,
limit)` and `historyVersion(market, code, version)`, both on the history table's primary key, for
`GET .../ai-gateway/history`, `GET .../ai-models/history` and the two `POST .../revert` routes
(`application/ai-settings-history.ts`): a revert is a forward change through `changeSettings` and
always spends `settings.ai-settings.revert`. The review reverter still never allows more AI. Full
note: docs/design/domain/platform-ai.md (Built in G4d3).

## Buyer reviews (reviews v2 phase 0, PR 1a)

- 23 settings for `reviews` (settings proposal of 5 Dec 2026, owner approved; Settings › Reviews,
  page in PR 2): `reviews-status` (`off|internal|read-only|on`, default and safe `off`; replaces the
  old `reviews.market_settings` switch, whose `active` row the migration
  `20261205200000_reviews_live_settings` moved to `on` with a history row), `reviews-emergency-stop`
  (own use case and route, reason always required, safe `on`), `reviews-product-reviews` and
  `reviews-seller-ratings`, the review and edit windows, title and text maximum lengths,
  `reviews-publish-mode` (`publish-clean|hold-text|hold-all`; never by stars), seven
  `reviews-check-*` switches (the text signals), the repeated-text thresholds (character run, word
  share in whole percent), `reviews-daily-cap`, and the seller reply switch, reply edit window and
  maximum length, and the seller report switch. Bounds are in `REVIEWS_BOUNDS`.
- Market config `reviews` keeps the initial values: a number with no row is the Market's config
  value, in the admin view and in a change's `before` (`application/reviews-defaults.ts`, the
  optional `defaultOf` of `viewSettings` and `changeSettings`), and in reviews, which lays the
  stored rows over its config.
- Keys `settings.reviews.view` and `settings.reviews.manage`, both protected (as the old switch's keys); every change and the
  stop spend `settings.reviews.change`. `reviews-status`, `reviews-emergency-stop` and
  `reviews-publish-mode` are reviewed at high risk where area `marketplace` is reviewed.
- Routes: `GET`/`PUT settings/admin/reviews`, `PUT settings/admin/reviews/emergency-stop`,
  `GET settings/admin/reviews/history?code=`.
- Facade `reviewsSettings(context)`: the stored rows of the 23 codes (`code -> value`; a bad row is
  its safe value), through `settings.read-reviews-settings` (anonymous) or its system twin; null
  when the store cannot be read, and reviews then fails closed as unavailable.
- PR 1b (owner decision of 5 Dec 2026) adds 14 codes (37 in all): `reviews-title-mode`,
  `reviews-text-mode`, `reviews-title-min-length` (0 to 50) and `reviews-body-min-length` (0 to
  500), refused above their longest (`range`, checked under the `reviews` page lock),
  `reviews-refunded-orders` and `reviews-pickup-orders` (safe `off`), `reviews-anonymous`, the two
  seller-rating questions and four `reviews-arrived-reason-*` switches, and `reviews-team-group`
  (a customer group UUID or `none`; high risk; own audit action
  `settings.reviews-team-group.changed` with the group id). The owner chose the customer group
  "Team" as the team accounts of `internal`.
- Blocked words (PR 1b): table `settings.reviews_blocked_words` (language, folded word 2 to 64
  characters; one live row per Market, language and word; removed, never deleted or edited:
  triggers). Routes `GET`/`POST settings/admin/reviews/blocked-words` and `POST
  settings/admin/reviews/blocked-words/:id/remove`; view and manage keys as the page, each add or
  remove spends `settings.reviews.change` and is audited by the word's row id only
  (`settings.reviews-blocked-word.added|removed`, no free text). At most 50 words an add and 500
  live words a language. Facade `reviewsBlockedWords` (use case
  `settings.read-reviews-blocked-words`, anonymous, facade only) gives reviews every live word.
- Unified blocked words, phase 2 (6 Dec 2026): the table is now `settings.blocked_words`, the
  Market's one live list (see docs/design/domain/content-filter.md, "One live list"). Each word has
  a category (`settings.blocked_word_categories`), a source (`base` from the Market file, `admin`)
  and a note; `settings.blocked_word_lists` holds the list version, moved with every change together
  with `settings.blocked-words-changed.v1`. A Reviews page word goes to the starter category
  Profanity. Job `settings.seed-blocked-words` seeds the starter categories and the Market file's
  words. New protected keys `settings.content.view` and `.manage` (for the phase 3 page), given by
  the migration to every role holding the matching reviews key.
- Admin page (PR 1b rows): General gains the Team group picker (by group name; by id without the
  customer groups key), Who can review, and the title and text rows; Moderation the Blocked words
  list (saved at once, not with Save); Sellers the rating questions and reasons.
- Admin page (PR 2): Settings › Catalogue › Buyer reviews (`apps/admin/src/reviews-settings`),
  tabs General (status, what buyers rate, time limits, lengths), Moderation (publish mode, the
  seven checks, repeated-text numbers, daily cap), Sellers (reply and report) and History (the
  changes of one setting, chosen by chips, as collapsed cards with before and after, 20 at a time
  with Show older; read-only; revision history phase 3). One save writes every changed setting of every
  tab; a Display tab comes with the first display setting (phase 1). The Emergency stop button in
  the header switches the stop on its own, with a reason, never with Save.
- Reviews v2 phase 3 (buyer reports): `reviews-buyer-report` (on/off, safe off), the number
  `reviews-buyer-report-threshold` (1 to 10, default 2) and `reviews-buyer-report-reason-<code>` for
  `personal-information`, `abusive`, `irrelevant`, `fake` (default and safe on). On the Moderation
  tab, section "Buyer reports". Read by reviews through `reviewsSettings`.
- Reviews v2 phase 3 (quick tags): `reviews-quick-tags` (on/off, safe off), the number
  `reviews-quick-tags-max` (1 to 8, default 3) and `reviews-quick-tag-<tag>` for the eight grocery
  tags (default and safe on). On the General tab, section "Quick tags".
- Lawyer answer 15 (27 Dec 2026): `reviews-hide-disputed-illness` (on/off, default and safe on) and the number
  `reviews-disputed-illness-check-hours` (1 to 168, default 48). On the Sellers tab, under the seller report switch.

## Footer social media and ABN (footer pages, phase 4)

- Settings › Storefront › Social media, its own page in the Storefront group at
  `/settings/storefront/social-media` since 18 Dec 2026, with no tab row (the old `/settings/social-media` redirects there; `apps/admin/src/social-media`; keys `settings.social-media.view`
  and `.manage`, the second protected, no step-up). Per network (instagram, facebook, tiktok,
  youtube, x, linkedin, pinterest, whatsapp, telegram) two settings: `social-<network>-enabled`
  (off, on; default and safe off) and `social-<network>-url` (`none` or an `https` link on that
  network's own host, at most 300 characters; look-alike hosts, user names and ports never match).
  The ABN (`company-abn`) moved to Business details (below) in footer management phase 4.
- Future (FE-20261218-storefront-tabs-by-permission): the Appearance page tabs (Appearance, Product
  listings) show to every admin today; hide a tab an admin may not view and keep the row on
  no-access and load-error screens.
- Values are never empty: an unset link is the text `none`. Migration `settings_value_length` raised
  the `market_settings` and history value limit from 64 to 400 characters, and
  `marketing_campaign_budget` to 1,000 (the list of alert kinds); a down.sql cannot run once the
  insert-only history holds a longer value.
- Audit: the switches use `settings.market-setting.changed`; links and the ABN use
  `settings.market-text-setting.changed` (only "set or not set", never the text; the text is on the
  history row).
- Public read: `GET settings/public/footer` (anonymous) answers the networks that are on AND have a
  link, in a fixed order, the ABN and the Business details names and address. An unreadable store answers none. The buyer site reads it
  with the shell (`loadShellContent`), re-checks every link, and hides the whole icon row when none
  qualifies. The copyright line shows "ABN 12 345 678 901" only when one is set.

## Business details (footer management phase 4, owner decision Q4 of 19 Dec 2026)

- Settings › General › Business details at `/settings/business-details`, the fifth page of the
  General group (`apps/admin/src/business-details`; keys `settings.business-details.view` and
  `.manage`, both protected). Every change spends a fresh two-step code
  (`settings.business-details.change`, Hassan PR 1930: the legal name and ABN appear on every page
  and mail). The one source of the company's details: the footer company line, the search
  engines' organisation data and the mail footer read them. The public read `GET settings/public/footer`
  also answers `legalName`, `tradingName` and `address` (all five parts, or null while one is unset);
  the buyer site's company line and the home page's OnlineStore node use them, and the SEO page no
  longer edits them (PR 2 of the phase). Every mail's footer company line is built from them
  (PR 3): settings implements `platform/mail`'s `MAIL_COMPANY_DETAILS` port
  (`SettingsMailCompanyDetails`, a read-only unit of the mail's Market, not a use case), and the
  frame keeps the configured `mailLayout.companyLine` while no legal name is set or the store
  cannot be read.
- Eight settings, each `none` until set: `business-legal-name` (at most 150 characters),
  `business-trading-name` (100), `company-abn` (eleven digits with valid check digits; the code it
  had on Social media, so a stored ABN stays in force), `business-address-street` (100),
  `business-address-city` (60), `business-address-state` (30), `business-address-postcode` (3 to 12
  Latin letters, digits, spaces or hyphens) and `business-address-country` (ISO 3166-1 alpha-2 in
  capitals that ICU can name; `XX`, `ZZ` refused). Text is plain (`isPlainBusinessText`): NFC,
  trimmed, no double spaces, no control, format (U+200C allowed), surrogate, private-use,
  unassigned, blank-rendering letter, line-separator or `<` `>` character, at most two combining
  marks in a row, no word mixing Latin with Cyrillic or Greek, never any spelling of `none`; length
  counted in code points.
- `GET` and `PUT settings/admin/business-details` (`changes` + `note`, all or nothing, each with
  its `expectedVersion`; refused in acting-as; reviewed where the Market reviews the area).
- Audit: `settings.market-text-setting.changed`, set or not set only; the text is on the history
  row.

## Agents (agents phase 2 B1, ADR-0045 decision 9)

- Thirteen settings on one page, Settings › Marketing › Agents (owner request of 13 Dec 2026
  10:32Z; data design `docs/design/data/agents.md` section 6): `agents-enabled` (off),
  `agents-payout-automatic` (off), `agents-payout-manual` (off), `agents-default-rate-bps` (1000)
  and `agents-max-rate-bps` (3000; both 0 to 10000), `agents-code-ttl-hours` (72) and
  `agents-code-max-ttl-hours` (168; both 1 to 168), `agents-referral-backdate-days` (30; 0 to 90),
  `agents-statement-close-day` (1; 1 to 28), `agents-statement-min-amount` (2000; 0 to 100000),
  `agents-negative-balance-alert-months` (3; 1 to 12), `agents-payout-day` (10; 1 to 28) and
  `agents-conversation-writes-per-hour` (30; 1 to 300). Safe values: every switch off, both rates
  0, lifetimes 24 h, backdate 0, minimum 100000, alert after 1 month, payout day 28, 10 messages.
- Routes `GET` and `PUT settings/admin/agents`. One pair of keys for the page, as Order acceptance
  and Reviews: `settings.agents.view` and `settings.agents.manage`, both protected (the page holds
  money values and the module switch; only the Platform Administrator holds them unless a senior
  custom role is given them). Every save spends a fresh two-step code (`settings.agents.change`,
  in place) and holds the page lock `agents`: the default rate may not pass the maximum rate, nor
  the code lifetime the longest lifetime (`default-within-maximum`, against the stored other
  value). The data design's "own keys per setting" is met at page level, as for the other pages.
- The bounds are the hard bounds, in code (`domain/definitions.ts`), not in Market config: a wider
  bound needs a release, which is stricter than the design's Market config bound.
- `agents-statement-min-amount` is a whole number of minor units applied in each statement's
  currency (statements are per currency), not the `<ISO 4217>:<minor units>` text of the monthly
  revenue target: one value serves every currency of the Market, and the bounds of the design are
  already minor units.
- `agents` reads them through `SettingsFacade.agentsSettings`, never an error: rule `anonymous`
  (the join, an admin, an agent) or the twin `settings.read-agents-settings-system` for a job. A
  missing row is the default; an unreadable store or a throw answers every safe value (module off);
  a stored default above its maximum is read as the maximum. Nothing reads them yet: B1's codes and
  join are the first reader. The screen comes in phase 4 D1.
- Review revert (Hassan, PR 1885): every Agents code is reviewed at high risk, and a rejected change
  is never reverted to the looser side (a switch back on, a higher rate, maximum, lifetime,
  backdate, alert delay or message limit, a lower minimum amount): that needs
  `settings.agents.manage` and a fresh two-step code. Tightening and the closing and payout days
  revert freely.
- The minimum amount assumes a two-decimal currency (AU, ZZ today); before a Market with another
  exponent gets agents, the value moves to per-currency amounts (`agents` refuses other
  currencies until then).
- The senior-admin mail of ADR-0026 decision 10 (named by ADR-0045 decision 9) is not built for
  any setting yet; it must exist before `agents-enabled` or a payout switch is turned on in
  production (phase 6 at the latest; owner switch-on checklist).
- `agents` shows anonymous callers (the join) only whether the module is on and the code lifetime,
  never the rates, payout switches or amounts, though the facade read is anonymous.

## Storefront product listings (lazy load, phase 1)

- Design: `design/storefront/lazy-load/storefront-lazy-load-design-fa.html` (john: automatic with a button
  after 3 loads, 24 per load, one setting for every device). The admin tab (Settings › Storefront settings ›
  Product listings, phase 2) and the buyer pages (phases 3 and 4) are built later; this phase is the API only.
- Four settings, no migration (definitions in code, rows in `market_settings`):
  `storefront-listing-style` (`numbered`, `load-more`, `auto`; default `auto`, safe `numbered`),
  `storefront-listing-page-size` (12 to 60 in steps of 12; 24), `storefront-listing-auto-loads`
  (0 to 10, 0 = never a button; 3) and `storefront-listing-max-products` (96 to 480 in steps of 12; 240).
  `IntegerBounds.multipleOf` is new: a value that is not a multiple is refused.
- Keys `settings.storefront-listing.view` and `.manage`, both protected (the Viewer role is at its key
  limit, like Social media). `GET` and `PUT settings/admin/storefront-listing` (`changes` + `note`, all or
  nothing, audited per setting: the style as `market-setting.changed`, the numbers as `number-changed`).
- Public read: `GET settings/public/storefront-listing` (anonymous, `no-store`) answers
  `{ style, pageSize, autoLoads, maxProducts }`. A missing row is the default; an unreadable store answers
  the numbered pages with today's 24. `maxProducts` is never below `pageSize`.
- Deferred (register): separate setting per device, per category, virtualized list.

- Storefront use (lazy load phase 3): `/c/[slug]` and `/search` read the public route once per request
  (`apps/web/src/catalog/listing-settings-source.ts`); a failed or malformed read, or the API off, means
  numbered pages of 24. The first batch and the numbered pager are always in the HTML; `through` is capped
  at `maxProducts / pageSize`, and a `?through=` address is `noindex`. Brand, store and offers pages follow in phase 4.

## Seller sign-up (seller sign-up journey PR 0.4)

- Since PR 2.4a the page also holds `seller-application-answer-days` (1 to 10, starts from the Market's
  `sellers.reviewAnswer.days`): within how many business days an application is answered. A stored value outside the bounds
  is never used: then no time is promised. See `docs/modules/sellers/notes.md`.
- The switch, `seller-sign-up` (`on` or `off`; default and safe value `off`): whether people can create a
  seller account themselves. A Market with no row uses its config (`identity.sellerSignUp.open`; AU closed,
  the local copy of `scripts/dev-panels-market.mjs` open). No migration.
- Page Settings, Sellers, Seller sign-up. `GET` and `PUT settings/admin/seller-sign-up`; keys
  `settings.seller-sign-up.view` and `.manage` (both protected, so given through a role), and every change
  needs a fresh two-step code (`settings.seller-sign-up.change`). Audited; reviewed at high risk.
- `identity` reads it through the platform port `SELLER_SIGN_UP_SWITCH`, provided here and made global by
  `SellerSignUpSwitchModule.register(SettingsModule)` (as the mail company line is). No cache: a change holds
  from the next sign-up. A store that cannot be read, or an unknown stored value, is closed and logged as
  `settings.seller-sign-up-closed-on-failure`: alert on it, because nobody can sign up while it lasts.
- Starting from config departs from ADR-0026 decision 5 (safe values not in config), as Reviews and store
  hours do: a Market file with `open: true` opens sign-up without an audit row or a two-step code, so such a
  file needs a security review. A test pins AU to closed.
- A rejected or withdrawn change never opens sign-up; it may close it.
- **Deploy:** the API before the site and the seller panel. AU is closed afterwards until an admin opens it.
  No default role lists the two keys: check before the deploy who holds `.manage`. Rolling the API back
  removes the check, so sign-up is open again.

## Allergen data entry (diet and allergen plan, DA1 part 2)

- Brief: project file `handoffs/diet-allergens/build-brief.md` (owner said build 18 Dec 2026). The admin page
  (Settings › Catalogue › Allergen data entry) is built in DA3; this part is the API only. No migration
  (definitions in code, rows in `market_settings`).
- Six settings: `food-entry-label-photo` and `food-entry-barcode` (`off`/`on`, off by default and safe;
  manual entry has no switch and always works), `food-low-sugar-max-g` (0 to 50; 5),
  `food-low-salt-max-mg` (0 to 2000; 120), `food-low-carb-max-g` (0 to 50; 5) and
  `food-free-from-coverage-percent` (1 to 100; 50, decision P4). Safe values: both methods off, thresholds 0
  (no "low" label on a guess), coverage 100. The threshold defaults are starting values; each Market checks
  them against its food code before release (register `food-thresholds-liquids`).
- The barcode switch cannot be turned on while `FOOD_ENTRY_BARCODE_CLEARED` is false (`validation.failed`,
  field code `licence-pending`, before any code is spent); register `food-entry-barcode-licence`.
- Keys `settings.food-data.view` and `.manage`, both protected. `GET settings/admin/food-data` answers the
  six settings, `labelRead { ready, reason }` and `barcodeAvailable`. `PUT settings/admin/food-data`
  (`changes` + `note`, all or nothing) spends a fresh two-step code on every change
  (`settings.food-data.change`, in-place step-up) and audits each setting (`market-setting.changed` for the
  switches, `number-changed` for the numbers). Switching a method off needs a code too: unlike the AI stop,
  nothing here is an emergency brake (the AI Gateway's own stop and capability switch are), and a threshold or
  coverage change moves what buyers see, so the whole page is one protected action.
- `labelRead.ready` is true only when the method is on, the AI emergency stop is off and the capability
  switch `ai-capability-catalog-label-read` exists and is on. That switch is registered with the capability
  `catalog.label-read` in DA2, so until then the reason is `capability-missing` and sellers enter by hand
  (fail closed). The gateway still checks its own gates on each call; the status is never a permission.
- Facade: `SettingsFacade.foodDataSettings(context)` for any caller (anonymous use case plus a system twin);
  never an error, every safe value on an unreadable store. It also answers `labelReadReady` (the same rule as
  the page's `labelRead.ready`), so the seller form shows the photo button only when the reading can work.

### Buyer warning texts (diet and allergen plan, DA4, owner decision of 20 Dec 2026)

- Twelve `food-text-<key>` settings on the same Food data page (card "Buyer warning texts"): the English
  text of each line of the product page's food preferences line and the cart's allergy warning (`match`,
  the three `clash-*`, `not-recorded`, `checking`, `unconfirmed`, `unknown`, `cart-count`, `cart-footer`,
  `cart-unknown`, `cart-line-unknown`). Each is `none` (default and safe: the site's own text) or plain text
  of up to 200 characters (`isPlainBusinessText` rules). A text that names allergens keeps `{names}` exactly
  once, `cart-count` keeps `{count}`; no other brace is allowed, so nothing else is read as a template.
- Saved with the rest of the page (same step-up); audited as `market-text-setting.changed` (set or not set,
  never the text).
- `FoodDataSettings.buyerTexts` holds the set ones. `GET settings/public/food-display` answers
  `{ enabled, texts }`; `texts` is empty while the switch is off.
- The buyer site uses them only for the Market's default language (English); other languages come from
  the Translations page as before. The site checks them again and drops a doubtful one (its own text shows).
  A cart whose facts could not be read shows the site's own "cannot check" text (the texts come with the
  facts). `cart-count` has one form for every number (no plural rules in an admin text).
- Only the text's form is checked, not its meaning (Hassan, PR 2005): a second admin's review or a preview
  before the switch goes on in production is register item FE-20261220-food-texts-second-review. "English"
  means the site's default language (`DEFAULT_LOCALE`), the same for every Market today.

### Buyer sign-in providers (owner request of 25 Dec 2026)

- Settings › Buyer accounts › Buyer sign-in decides which sign-in providers the buyer site offers: one switch
  per provider, `buyer-sign-in-google` (`off`/`on`; on by default, as before the setting; safe value off)
  and `buyer-sign-in-facebook` (off by default, owner decision; safe value off).
  No migration (definitions in code, rows in `market_settings`).
- Email (one-time code or password) has no switch, so no buyer is ever locked out. A buyer who joined with a
  provider that is off now logs in with a code sent to the account's email, which that provider or an emailed code had verified. A Market with
  `socialSignIn` must have `emailCode` (checked at start-up). Codes share the Market's hourly mail cap, so
  after a provider with many buyers goes off, watch the cap. Open sessions stay open when a provider goes
  off, and connected accounts work again when it is back on.
- A provider works when three things hold: its switch is on, the server holds its keys, and the Market names
  its redirect URI. `identity` checks all three when it lists the providers, at the start and at the callback
  (sign-in and connect), so a switch turned off while a person is at the provider ends that flow before the
  code is spent. Hiding the button is never the control.
- Keys `settings.sign-in-methods.view` and `.manage`, both protected. `GET settings/admin/sign-in-methods`
  answers the switches and, per provider, `ready` (keys and redirect URI are there; null when it cannot be
  told). `PUT` (`changes` + `note`) spends a fresh two-step code on every change
  (`settings.sign-in-methods.change`) and audits `market-setting.changed`. Reverting a change on the review
  page never switches a provider on again.
- Facade: `SettingsFacade.signInMethods(context)`, never an error; every provider off on an unreadable store.
  `settings` imports `identity`, so `SignInSwitchesBindingModule` hands the switches to identity at start
  through a restricted contract (`IDENTITY_SIGN_IN_SWITCHES`); unbound, every provider is off.

## Tax settings (tax section PR 1.1, ADR-0073 decisions 6.2 and 10, 2026-12-26)

- Page Settings > Tax settings, `/settings/tax`; `GET` and `PUT settings/admin/tax`. Keys `settings.tax.view` and
  `settings.tax.manage`, both protected.
- Saved with the Save bar and reviewed like other settings of the marketplace area: `tax-report-period` (`month` or
  `quarter`). **Nothing reads it yet**: the page says so. The PR that builds the reports takes that sentence out.
- `tax-seller-threshold` and `tax-seller-warning-percent` are **gone** (tax section PR 4.2). They took effect at once and
  nothing read them; the law and tax rule `seller-registration-warning` replaced them. A row an admin saved before stays
  in the table and does nothing: set the rule if its number was not the starting one. The audit keeps both names for the old entries.
- Shown with them: the month the tax year starts in, from the law and tax rule in force (below).
- Two controls, never accepted by the `PUT`: `tax-difference-days` (0 to 30, starts at 14; a value that is not
  allowed counts as 0) and `tax-second-admin` (starts off; an unreadable or odd value counts as on). They change
  by a proposal with a reason (`settings.tax_setting_proposals`, one open proposal per setting), then an approval
  with a two-step code for `<proposal id>:<version seen>` (`settings.tax-control.change`). Withdrawing needs one
  admin, because the control stays as it is.
- **Second admin required.** Turning it on needs two admins who count; while it is on, the proposer cannot
  approve and both must count, so turning it off needs the second admin too. An admin counts when they are an
  active Platform Administrator with a second factor who has held the role for 72 hours
  (`SECOND_ADMIN_WAIT_HOURS`, `identity`'s `settledPlatformAdmins`). A role change is in force before its review;
  the wait gives the review time to stop an admin who makes a second account. Enabling a disabled account starts
  the wait again (`identity.accounts.enabled_at`).
- **Before the switch is turned on for the first time:** 72 hours only delay an admin who means harm: nobody has to
  approve the grant, and that admin can disable the other one. FE-20261226-tax-key-grant-prior-approval and
  FE-20261226-tax-second-step-sellers-categories come first (security review of this PR).
- Facade: `taxDifferenceDays` and `taxSecondAdmin`. Each module reads the rule **before** its unit: a change that
  is already running when the switch turns on ends under the old rule. Accepted, because the switch works from the
  next decision.
- While it is on, a seller's GST details (`sellers`) and a category's tax rule (`catalog`) cannot be changed: their
  drafts belong to one admin, so they refuse with `tax.second-admin-no-step`. The dialog says so before it is
  turned on (FE-20261226-tax-second-step-sellers-categories).
- If one of only two admins who count leaves, nobody can approve until a new Platform Administrator has held the
  role for 72 hours. There is no way around it in the panel.
- Release: migration, all API and worker nodes, then the admin panel. A node of the release before knows neither
  control: change them only after every node runs this one.

## Connections: keys of outside services (ADR-0080, PR 1, 2026-12-27)

- The store, the sealing and the reader port are `platform/connections`; permissions, use cases, audit, event and routes are here.
  Page: `apps/admin/src/connections` (PR 2, below). First service: `abn-lookup`, read by sellers through `CONNECTIONS`.
- Routes `settings/admin/connections`: the list, the history of a service, a draft, apply, restore, remove, leaked. Keys
  `settings.connections.view` and `settings.connections.manage`, both protected.
- **Off by default:** without `CONNECTION_KEY_WRAPPER` nothing can be saved (`settings.connections-no-key-store`).
  `scripts/dev-local.bat` switches on the `file` driver for the pilot (`scripts/connection-key.mjs`).
- Step-up `settings.connections.change`, bound to a subject: `<draft id>:<version seen>` for a draft,
  `<command>:<service>:<version>` for the others. The answers carry the subjects, the panel does not build them.
- Remove and leaked work without a wrapping key; also for a service that has only the environment's value. The row they
  leave (a removed one) keeps that value ignored.
- `settings.connection-changed.v1` puts a notice in the bell of every admin with the view key, the author too.
- `settings.erase-expired-connections` runs hourly in the worker. The staging compose file has no worker yet, so there an
  expired set stays sealed in its row until the next draft of any service in that Market (it erases them first).
- Release: migration, all API and worker nodes. A node of the release before has no Connections and reads the environment, and
  a worker of the release before drops the notice of a change. So add or change keys only after every node runs this one. The
  same holds for each service added later.
- A draft, an apply and a command take the lock `settings.lock-connection` (class 1716) before they read.
- A service for the whole site cannot be saved or restored on a stack with two Markets. A stored set can be taken away; the server's own value cannot.
- A new service: a file in `platform/connections/services/` (with a `probe`, when it can be tested), its code in
  `CONNECTION_SERVICE_CODES` here and in `notifications`, its switch in the map of `settings.module.ts` when it has one,
  an entry in `apps/admin/src/connections/services.ts`, its words under `connections.service.<code>`, the panel's notice
  type and text, its row in the help page `apps/docs/.../admin/settings/connections.md`, and the two catalogue snapshots. A test compares the three lists on
  the server only; the panel's text falls back to "an outside service". A field added to a service makes its saved sets
  unreadable: they are entered again.

### The page and the test (PR 2, 2026-12-27)

- **A test** is one request of the service's `probe`: https, a fixed host, no redirect, 5 s, 64 KiB, no retry. The log says the
  service and the outcome only. `POST .../<service>/test` tests the key in use; a draft and a restore are tested first.
- **Outcomes:** `working`, `refused`, `no-answer`. A refused key is never stored (409 `settings.connection-refused`). With no
  answer nothing is stored either (409 `settings.connection-no-answer`), unless the request says `acceptUnchecked: true`.
- **Limits:** 10 tests an hour for one admin and service, 30 for one Market and service, counted apart for "Test
  connection" and for saving or restoring, so that the button never blocks a new key. They do not use up the sellers'
  register budget. A test that failed counts too.
- `platform.service_connection_checks` holds the last outcome of each set, and one of the server's own value. No value, no
  answer of the service.
- **Check ABNs automatically** is the runtime setting `seller-register-lookup` with a two-step code, on the Seller sign-up
  page. API and worker follow it (`FollowedBusinessRegisterSwitch`, 15 s). Its start value is
  `sellers.registerLookup.enabled` of the Market file.
- **Remind sellers automatically** (`seller-application-reminders`, same page, off) is read by the hourly job of `sellers`
  (`settings.read-seller-reminders-system`). It is not followed: a change counts from the next run.
- **Which Markets:** a service says in `usedIn` whether a Market's configuration names it (ABN Lookup: the adapter `abr`).
  Elsewhere it is not offered, but a stored key can still be removed or marked as leaked.
- The last test of the server's own value counts only since this process started, because the value may be another one now.
- The audit rows `drafted` and `changed` say in `test` whether the values passed a test, had no answer, or were not tested.

### Google and Facebook sign-in (PR 3, 2026-12-27)

- Services `google-sign-in` and `facebook-sign-in`, both for the whole site. Identity asks `CONNECTIONS` at every use
  (`identity/infrastructure/social/provider-clients.ts`) and keeps nothing, so a new key works at once. Without a saved
  set the environment values work as before. A saved set that cannot be read counts as no client, never as the environment.
- Google's Client ID and Facebook's App ID are fields of the kind `public`: shown in full, and changed with the same two-step code.
- `callbackAddress` of a service is the address an admin enters at the provider. It comes from the Market file and the
  answer carries it as `callback`; `callback.address` is null when the Market has none, and the method stays hidden then.
- The switch shown is the one of Buyer sign-in. **Google is on by default**, so its first key shows the button; Facebook is off.
- **The test** asks the token endpoint of Google with a refresh token that does not exist (`invalid_client` = refused,
  `invalid_grant` = working) and asks Facebook for an app token. The refusal of Google was seen for real; the other
  answers come from the documents of the providers (FE-20261227-connections-sign-in-real-key-trial).
- Another App ID breaks every Facebook link, because Facebook's user ids belong to one app
  (FE-20261227-connections-facebook-old-links). The page warns about it before the change.

### Mapbox maps (PR 5a, 2026-12-27)

- Service `mapbox-maps`, for the whole site: a public token for the buyer site, one for the admin panel, and three styles with a
  standard value. Every field is `public` (shown whole). An `sk.` token does not fit the form. The test asks Mapbox's Tokens API
  about each token; it does not say whether a token allows our addresses.
- The API holds no Mapbox token of its own: `MAPBOX_MAP_*` and `PANEL_MAPBOX_*` live with the site and the panel. So the page says
  "Not set" while the server's tokens are in use, and its text says that they may be.
- `GET shipping/map-key` (anonymous, the site token and style only) and `GET dashboard/admin/seller-map/street-map` (the keys of the
  seller map, the panel token and styles). Both answer `panel`, `server` (nothing was ever saved: use your own environment) or
  `off` (taken away, unreadable, not read yet, or the Market's `mapboxEnabled` is off). A read that fails is `off` too.
- The site's proxy and page share one read for 8 seconds. The panel's proxy reads once and hands the page the answer.
- A site token equal to the site's own `MAPBOX_SEARCH_TOKEN` is not sent to a browser (log `storefront.map-key.refused`). Since
  PR 5b a save compares the tokens of the maps and of the search (`apartFrom`, below).
- **Release:** the API first, then the site and the panel. The other way round the maps are plain until the API follows.

### Mapbox address search (PR 5b, 2026-12-27)

- Service `mapbox-search`, for the whole site: one `secret` token (`pk.` or `sk.`). The search moved from the buyer site and the seller
  panel into the API (`docs/modules/shipping/address-search.md`), so neither holds or gets a token.
- The page of the design had a field for the countries. There is none: the country is that of the Market's own addresses
  (`customers.address.countryCode`), so it cannot be set wrong.
- `apartFrom`: this service and `mapbox-maps` may not share a value, in either direction (field code `used-elsewhere`). A map's
  token is in every browser. Compared with what the other one uses here and now, when a set is entered,
  applied and restored. Two changes in the same instant on both services can pass each other, and a set of the other service
  that this server cannot open is not compared (FE-20261227-connections-apart-unreadable).
- The server's own value is `MAPBOX_SEARCH_TOKEN` of the API (`SELLER_MAPBOX_SEARCH_TOKEN` in `.env.production`).

### The AI keys and the confirmation of an account (PR 4, 2026-12-27)

- Services `claude-bedrock`, `claude-anthropic`, `mondapac-intelligence` (`services/ai-routes.ts`), one key per Market. The model
  entry point asks for the key at each call (`ROUTE_CONNECTIONS` in `platform/ai/model-gateway.ts`).
- **AI stays off.** A key lifts none of the router's conditions; `model-choices.spec` proves it on the checked-in catalogue.
- **`accountConfirmation`** on a service: a new set answers `none`, reason `unconfirmed`, until `POST .../<service>/confirm`
  (subject `confirm:<service>:<version>`, action `confirmed`). It is `service_connections.confirmed_value_id`; it counts while it
  equals the current set. The page shows such a set as `source: panel` with `accountConfirmed: false`.
- **`offered`** on a service: false makes it unused, the server's own value too, hides it here when there is
  nothing to take away, and refuses every change but remove and leaked
  (`settings.connection-not-offered`). `claude-anthropic` is offered only where `AI_TEST_ROUTES` names its route.
- **Tests:** Anthropic lists one model name; Bedrock counts the tokens of one word. Neither runs a model. 401 is refused; anything
  else than the expected answer says nothing about the key. Our own model has no test yet
  (FE-20261227-connections-in-house-key-test); `tested: false` tells the page not to promise one.
- **On or off** of the three is computed (`AiModelChoices.routeInUse`): no emergency stop, a capability that is on, and a
  usable route of that kind among its models, without asking for the key: it says On when a new key would be used at once.
- A form refuses the known beginnings of the other provider's keys (`sk-ant-`, `ABSK`, `bedrock-api-key-`), so that a key pasted in
  the wrong form is not sent to a stranger for its test.
- Roll-back: the release before reads the environment for these services. Take a removed or leaked key out of it first.
- The pilot's `file` driver keeps only the Anthropic test key; the other two are high risk and need `kms`.

### The couriers and the double webhook secret (PR 6, 2026-12-27)

- **Services:** `mondapac-drive`, `uber-direct`, `zoom2u`, `doordash-drive`, `auspost`. One set for each Market, all high risk:
  the `file` driver of a pilot refuses them (409 `settings.connection-high-risk`, and `blockedBy` says it before).
  `shipping` reads them through `courier-keys.ts` at each use; the hosts and the DoorDash token are in `platform/couriers`, shared
  with the probes. A client that caches a token keeps it by the `revision` of the keys, so a change drops it.
- **All couriers are off by default.** The switch is a setting of its own (next section); `enabled` in the Market file is only its start value.
  Saving keys starts nothing: `connection-switches.spec` and `courier-keys.spec` prove it.
- **Tests of the keys** ask for a record that does not exist. "Not found" would also be the answer of a service that does not look at the key,
  so the same question with a wrong key must be refused, else the outcome is `no-answer`.
- **A field with `webhook: true`** counts for 24 hours more after a replace, a restore or the first save (ADR-0080 decision 6.4).
  Read it only through `CONNECTIONS.signedWith`; the comparison is the adapter's (constant time). Not read yet or not
  readable: the webhook answers 503, so the courier sends the event again.
- `platform.service_connection_events` holds the time of the first event of each saved secret, none of the server's own. Each
  process writes it in its next round (15 s), at most once; a write that fails is tried again. The first one written stays:
  another process may have seen an earlier one, and a process that stops before its round loses the one it saw.
- **Words:** `useConnectionWords` gives each text the number of fields as `keys`, so one text says "key" or "keys".

### The switches of the couriers (2026-12-27)

- **Settings:** `courier-mondapac-drive`, `courier-uber-direct`, `courier-zoom2u`, `courier-doordash-drive`, `courier-auspost`,
  each `on` or `off`, high risk, safe value `off`; until an admin changes one it is `enabled` of the Market file, `off` for all in AU. `GET`/`PUT settings/admin/couriers`, permissions
  `settings.connections.view` and `.manage`, step-up `settings.couriers.change`. The panel shows them on Delivery fleets.
- **Live value:** `LiveCourierSwitches` (`platform/market-config`), published in each process every 15 s (`FollowedSettings`, shared
  with the switch of the ABN checks). `shipping` and `sellers` read it; neither imports `settings`.
- **Off means no NEW work.** `SwitchedCarrier` refuses quotes and bookings. Status, cancelling, polling and webhooks go on
  (`CarrierGateway.reachable`), so a parcel on its way is never lost.
- **An earlier try stays open:** when a courier may hold a booking (a timeout) and is then switched off, the answer is `unknown`, never
  `no-carrier`, and nobody else is asked, so no paid delivery is lost or doubled. A stored quote of a courier that is off is not used.
- **Until the first read of the switches every courier is off**, whatever the file says. A booking then answers
  `shipping.carrier-unavailable` and is tried again, never `no-carrier` (`CarrierPolicy.couriersKnown`); the same while a courier that is on
  waits for the first read of its keys (`starting`).
- **An unanswered try, then a refusal of the key** in the same call is `carrier.unavailable` (Mondapac Drive, DoorDash), and so is a DoorDash
  409 whose delivery cannot be read back: the first try may have booked, so no other courier is asked.
  The same in a later call: whatever a courier that never answered says when it is asked again, a refusal too, no
  other courier is asked; an admin asks the courier.
- **"The courier has no booking for it"** (Mark as checked on `carrier-unknown`, reason `not-booked`): shipping forgets the unanswered try
  (`shipping.clear-carrier-attempt`), then the part becomes `no-carrier` and an admin can book another courier.
  The server first names the courier that never answered and when it was asked (`ordering.carrier-try-open`), and the
  admin confirms for that one try; another try in its place is named again. The forgotten try is in the audit trail
  (`shipping.carrier-attempt.clear`).
- **On is not enough:** without keys a courier is still not offered (`courier-keys.ts`). A revert never turns one on.

### Stripe, test mode (PR 7, 2026-12-27)

- **Services:** `stripe` (whole site: secret key, publishable key, payment method configuration) and `stripe-webhooks` (per Market:
  the platform's and the Connect signing secret). ADR-0080 decision 9 has the rules.
- **`mustAnswer: true`** on a service: `acceptUnchecked` has no effect, for a save and a restore. **`canSave(config)`**: false gives
  `blockedBy: settings.connection-account-not-set` before anything is typed. Neither touches what is in use already.
- A probe gets `stripeAccountId` in its context. The view says `tested` (values are tested before a save) and `mustAnswer`.
- `CONNECTIONS.siteStateOf(service)` is for a caller without a Market; it throws for a service that is per Market.
- **`serverOnly(config)`** (both services, ADR-0086): on a server in live mode nothing is saved or restored here and no stored row counts;
  only a stored set can be taken away (409 `settings.connection-server-only`).
- The server's environment may lack the publishable key: the page shows it as not set, and the buyer site uses its own.

### Amazon SES and the Email sending page (PR 9, 2026-12-27)

- Connection `amazon-ses` (whole site, `highRisk`, `mustAnswer`): `acceptUnchecked` never counts for it, and without the server's
  `MAIL_SES_*` settings no key can be saved (`settings.connection-server-not-ready`). Its test asks STS whose key it is.
- Switch `mail-sending-ses` of a Market, off by default: `GET` and `PUT /settings/admin/email-sending`, step-up
  `settings.mail-sending.change`. On is refused with 409 `settings.mail-sending-not-ready` while something is missing
  (`server`, `key`, `key-not-working`); off always works. API and worker follow it within 15 seconds.
- `settings.connection-changed.v1` took the new service code in place: the event was not released yet.
- The rest: [email-sending.md](../notifications/email-sending.md), [the runbook](../../security/runbooks/amazon-ses.md).

## Law and tax rules (ADR-0076, 2026-12-26)

- Page Settings > Rules, `/settings/tax/rules`; API `settings/admin/law-rules` (`GET`, `POST /preview`, `POST /versions`,
  `POST /versions/:versionId/cancel`, `POST /holds`). Keys `settings.law-rules.view` and `.manage`, both protected.
- Registry `domain/law-rules.ts`, starting values `infrastructure/law-rule-market.ts`, table `settings.law_rule_versions`.
- **What reads a rule today:** the seven retention rules, the clean-ups of `sellers`, `identity`, `engagement` and `catalog`; `tax-year`, only the sentence on Tax settings;
  `platform-discount-tax`, checkout in `ordering` (frozen on the order); `commission-tax`, `tax`, for the terms checkout freezes and the previews show; `commission-returned`, `commission-payouts`, for
  what becomes of commission given back after its tax invoice (tax PR 3.5); `own-tax-costs`, `reporting`, for Mondapac's own tax (by the day of each cost); `seller-registration-warning`, the notice on
  the seller's dashboard (`reporting`); `invoice-limits`, the invoices of
  `ordering` (`buyerDetailsMinor` only: every sale gets an invoice, so `requiredMinor` changes nothing; tax PR 3.1).
- **Rules that protect buyers** (R3): `was-price` is read by `promotions` (so by `search` too), `marketing-mail` by
  `notifications`, `points-notice` by `loyalty`, `plan-notice` by `memberships`. `seller-terms-acceptance` is read by `sellers`
  (its starting value asks nobody; unreadable, nobody is asked and no seller is stopped or opened), and so is
  `seller-payout-account` (its starting value does nothing; the same when it is unreadable), `buyer-terms-notice` by `notifications` (its starting value
  tells nobody; unreadable, nothing is sent). Each reads through a port of its own,
  before its unit. When a rule is missing or cannot be read, no earlier price shows, no marketing message leaves, and
  nothing is published that would need the notice. `marketing-mail` allows 1 or 2 messages, because
  `notifications.marketing_mail_slots` keeps two instants (FE-20261226-marketing-messages-more-than-two).
- The starting values of the two notices (60 and 30 days) and of "2 messages in 7 days" are constants in
  `law-rule-market.ts`; no Market file holds them.
- The two-step code is given for a digest of the rule, its values, its start and the version it follows
  (`subject` of the preview), so it schedules what the admin saw and nothing else.
- Writes of a Market take the page's lock first; the chain is also held by two unique indexes and a trigger that uses
  the clock of the database.
- **The past of a rule** (tax section PR 3.6): `SettingsFacade.lawRuleTimeline` gives what a rule said since the beginning, the
  oldest first, to an admin's report of past days. It leaves out a change still to come, a cancelled one, and every name and reason;
  one damaged version is an error for all of it.
- **To add a rule:** the registry, its starting value, a CHECK of its own and its name in `law_rule_versions_rule_check`,
  `LAW_RULE_CODES` in `notifications`, the two catalogue snapshots, the words `law-rules.*` of the admin panel and the
  key in `law-rule-sources.contract.spec.ts`. Its limits are there against slips of the keyboard.
- **Never** add a field to a rule or narrow a limit: stored rows, cancelled ones too, would fail the CHECK, and the
  trigger refuses to change them. Use a new rule. A changed `platform-discount-tax` also needs the seller page
  `marketing/campaigns.md` ("GST on a shared discount") put right, and a changed `commission-tax` the seller page
  `accounting/earnings.md` ("GST on the commission"). The `down.sql` of a migration that adds a rule refuses while rows of
  that rule exist.
- A clean-up asks for its period again before every batch (`RETENTION_PERIODS`, `platform/retention`), never inside a unit.
  `toDeleteBy` answers null when there is no rule, it is on legal hold, or either cannot be read: then nothing is deleted
  and `settings.retention-rule-unreadable` is logged. `inForce` is for reads and for an end that is stored.
- **Legal hold.** Table `settings.law_rule_holds`, append-only, numbered per rule: the last decision counts. It starts at once
  and ends 720 hours after the end is decided. What is already being deleted at that moment (one statement, one
  file or one account) finishes. It stops the clean-ups only: an erasure a person asks for goes on. Every admin who may
  change rules hears of a hold and of its end. Its
  code is for the rule, the last number the admin saw and what is decided.
- **What a shorter period deletes** is counted by the module that owns the records (`RetentionCounters`, registered when the
  module is built): records there now, up to 10,000, at most 3 seconds, else "not known". A new retention rule brings its
  counter; `email-mark` has none, because a mark keeps its own end.
- Release: migration, every API and worker node, then the admin panel. A node of the release before still reads the
  Market file: change a rule or place a hold only after every node, the workers above all, runs this one: a worker of the release before knows no hold. **Before going back to that release**,
  copy the rules in force into the Market file, and end no hold by it: the old clean-ups know no hold and would delete by the old number. The `down.sql` of the retention rules refuses while a hold or a version of those rules exists. Give `settings.law-rules.*` to a role, if others
  than the Platform Administrator need the page.
- **Second admin.** Table `settings.law_rule_proposals`: a change, a cancellation that takes something away or the end of a hold
  waits there while "Second admin required" is on. The approval runs the same code as the act of one admin, with
  the approver's clock, so an old proposal can be refused for its notice: withdraw it and make it again. Turned off
  meanwhile, one admin can approve what still waits. The audit row of the act names the proposer. A node of the release before
  answers `tax.second-admin-no-step` and never touches a proposal. The `down.sql` drops the proposals; what was approved stays.
