# engagement: build notes (speed mode)

The shopping behaviour behind personalization. The owner approved the personalization plan on
2026-10-18 (handoff `handoffs/personalization.md`, decisions 1 to 6); under speed mode there is no
separate G1/G2 brief. This module is package 1a of that plan. Package 1d (recommendations) reads
what it records through methods it will add to `ENGAGEMENT_FACADE`.

## Package 1a: behaviour capture

- Table `engagement.behaviour_events`: one row per event, inserted and deleted, never changed.
  Subject: `account_id` (signed-in customer) or `guest_hash` (SHA-256 hex of the engagement guest
  cookie token), exactly one (CHECK). Kinds and their columns (CHECKs):
  `product-viewed` (product, offer?), `category-viewed` (category), `search-performed`
  (search text), `added-to-cart` (offer, variant). Ids are plain UUIDs with no foreign key.
- Table `engagement.personalization_settings`: the customer's switch, one row per Market and
  account. No row means on.
- Route `POST /engagement/events` (customer route population, reads the session, `no-store`):
  the storefront reports an event with a closed body `{ kind, productId?, offerId?, variantId?,
categoryId?, query? }` and gets `{ recorded }`. A signed-in customer goes to
  `engagement.record-event` (`own-resources`, CSRF), anyone else to
  `engagement.record-guest-event` (`anonymous`, listed in
  `test/contracts/http-reachable-anonymous-system.json`). Abuse is bounded by the global
  per-origin rate limit (`default` class).
- Guest consent (owner decision 2026-10-18, cookie bar option A): a guest's event is recorded
  only when the storefront sends `Engagement-Consent: granted`, which it does after the buyer
  accepts the behaviour cookie in the cookie bar. Without it the guest is treated like
  `Sec-GPC: 1`: nothing recorded, no cookie set, a guest cookie sent is expired. Withdrawal: the
  storefront stops sending the header. Every guest call without the header expires a guest
  cookie sent, a refused (400) call too, so withdrawal works even when the storefront's own
  consent cookie is gone. Signed-in customers use the account switch instead.
- Host: no deployment is decided yet. The API sets the guest cookie on the host that serves
  it. If the API is served on the storefront's own host (through the storefront's server, the
  BFF), the storefront can also delete the cookie itself; if it is a separate API host, the
  expiry above is the only withdrawal path, and it is enough on its own.
- Guest cookie `__Host-engagement-guest-<market>` (Secure, HttpOnly, SameSite=Lax, Path=/), 32
  random bytes, set on the first recorded guest event with `Max-Age` 30 days and never extended,
  separate from the cart cookie. Only its hash is stored. A guest's history is not merged into an
  account at sign-in.
- Routes `GET/PUT customers/me/personalization` `{ enabled }` (customer sessions only, CSRF on
  the write): `engagement.view-personalization`, `engagement.set-personalization`.
- Job `engagement.purge-expired-events`, daily per Market (rule `system`).
- Facade `ENGAGEMENT_FACADE.forgetAccount` (rule `system`): deletes an account's events and
  switch; for account deletion (customers package 5), which does not exist yet.
- No permission key, no domain event, no outbox row.

## Package 1d-1: recently viewed and "for you"

- Facade `ENGAGEMENT_FACADE.recentViews(context, { globalPrivacyControl, consent, guestToken })`:
  the subject's distinct viewed product ids and category ids, newest first, at most 50 of each;
  ids only. The subject is the context's customer account or the guest cookie's token (hashed
  here), never a request field, always inside the call's Market. Empty (and nothing read) with
  `Sec-GPC: 1`, with the customer's switch off, and for a guest without `Engagement-Consent:
granted` or a well-formed cookie. Reads only: no event, no token, no cookie. Two use cases
  (`engagement.recent-views`, `own-resources`; `engagement.recent-views-guest`, `anonymous`), chosen
  by the actor. `recentViewsRequestOf(headers, marketId)` (contracts) reads the three request
  signals the way the recording route does.
- The index `(market_id, account_id | guest_hash, occurred_at DESC)` of package 1a serves the read
  (checked by `EXPLAIN` in the DB spec); no migration.
- The two routes live in `search` (the summaries come from its read model, and `engagement` cannot
  depend on `search`): `GET /engagement/recommendations/recently-viewed` and `GET /search/for-you`,
  both `?limit=1..24`, customer route population with `@ReadsSession`, `no-store`, no cookie ever set,
  extended or cleared. See `docs/modules/search/search.md`.
- Certification is never a signal. No tag is read. A category counts as certified when a published
  claim policy row of certification names it with a basis other than `NOT_APPLICABLE`
  (`CERTIFICATION_FACADE.certifiedCategoryIds`); those categories are left out of "for you".
  Subcategories of a certified category are not followed yet.

## Package 1d-3, part B: block impression and click counts

- Table `engagement.block_counts`: one row per (Market, page, placement, UTC day) with two counters,
  `impressions` and `clicks` (CHECK >= 0), and `updated_at`. **Aggregate numbers only and no
  personal data**: no account, guest token, cookie, IP address, user agent, session or any
  per-visit column, and an event is never stored, so one visit cannot be told from another. The
  primary key `(market_id, page_id, day, placement_id)` serves the stats read of one page over a
  range of days as a tight key range (the placement is last, so the upsert pays nothing); the index `(market_id, day)` serves the purge. The app
  role has `SELECT`, `INSERT`, `DELETE` and `UPDATE` on the counters and `updated_at` only.
- Route `POST /engagement/blocks` (customer route population, **no session or cookie read**, none
  set, `no-store`, always 204 once the body is valid): `{ events: [{ pageId, placementId, type }] }`,
  1 to 20 events, closed objects, `type` is `impression` or `click`, ids are canonical UUIDv7.
  Identical events of one request count once. `Sec-GPC: 1` counts nothing (still 204). Use case
  `engagement.record-block-events` (`anonymous`, listed in
  `test/contracts/http-reachable-anonymous-system.json`). Rate limited per client origin by the
  platform limiter in the `default` class (300 a minute for AU); neither the body, the ids nor
  the address are logged.
- An event is counted only when the placement is served now on that page in the Market:
  `STOREFRONT_FACADE.servedPlacements(context, pageId)` (storefront contract, rule `anonymous`,
  read only) answers the ids of the enabled placements of the page's published version, empty for
  an unknown, unpublished, archived or not-yet-live page, so random ids make no rows and nothing
  tells a valid id from an invalid one. engagement reaches it through the port `ServedPlacements`
  (`infrastructure/facade-served-placements.ts`); storefront does not depend on engagement.
- The count is added to in the database (`upsert` with `increment`, one write unit, blocks in a
  fixed order so concurrent requests do not deadlock); the day is the UTC day of the injected Clock.
- Job `engagement.purge-expired-block-counts`, daily per Market (rule `system`): deletes rows of
  days before today minus 13 months.
- A request names at most 2 distinct pages (`events`, `too-many-pages`, 400): a beacon reports one
  page view, and storefront is asked once per distinct page, so a request costs a constant number
  of reads.
- **The counts are unverified.** Anyone can send valid served ids (rate limited per origin only), so
  a block's impressions can be inflated and clicks may exceed impressions. They are for admin
  statistics, shown as reported. They must not drive automatic ranking, selection or payouts
  without a separate anti-abuse review. The counters are INTEGER (an increment past 2^31 in one
  block-day would fail with 22003, unreachable at rate-limited volume).
- Rate limit: the route uses the shared `default` class. A dedicated `beacon` class (with the
  `rate_limit_counters_key_check` migration and its own per-minute limit), and a web that batches
  events (one request per page view plus one per click), are to be added before package 1d-4 wires
  the buyer web; not in this PR.
- Part C, admin read: `GET /engagement/admin/block-stats?page=&from=&to=` (admin session,
  `no-store`), use case `engagement.view-block-stats` with storefront's permission
  `storefront.page.stats` (declared and registered by storefront; engagement only checks it, so
  storefront does not depend on engagement). One page, UTC days `from` to `to` both included, at
  most 92 days; answers each block's totals and its days with a count, most shown first, and
  `truncated` when the span holds more than 5,000 rows. A page with no counts or of another
  Market answers no blocks. Read-only unit. The numbers are unverified (anyone can send valid
  ids, clicks may exceed impressions): shown to admins as such, never an input to automatic
  ranking, selection or payouts without an anti-abuse review. Shown in the page editor's module rows
  since page editor PR 5.2 (see storefront notes); the buyer site sends the events since the same PR.

## Showcases phase 5: showcase view and click counts

- Table `engagement.showcase_counts` (migration `20261222070000`): one row per (Market, showcase,
  UTC day) with `impressions` and `clicks`, the same rules as `block_counts` (no person, cookie,
  address or user agent; CHECKs on scope and non-negative counts; grants SELECT, INSERT, UPDATE of
  the two counters and `updated_at`, DELETE). Plain showcase id, no foreign key.
- Route `POST /engagement/showcases` (customer route population, no session or cookie read, none
  set; `default` rate class; always 204 `no-store`): 1 to 16 events `{ showcaseId, type }` naming
  at most 8 showcases; identical events count once; `Sec-GPC: 1` counts nothing. Use case
  `engagement.record-showcase-events` (`anonymous`, on the anonymous route list). An event counts
  only for a showcase storefront answers as live now (`StorefrontFacade.liveShowcases`, one read
  per request); others are skipped without a sign. Counted wherever the showcase is placed.
- Admin read `GET /engagement/admin/showcase-stats?ids=&from=&to=` (admin session, `no-store`),
  use case `engagement.view-showcase-stats` with storefront's `storefront.showcase.read`: 1 to
  100 ids (one page of the Showcases super list), at most 92 UTC days; one entry per asked
  showcase in the order asked, zeros when it has no count, `truncated` past 10,000 rows. With
  today's caps a read holds at most 100 x 92 = 9,200 rows, so `truncated` is always false; it
  guards a later change of the caps (rows come by showcase then day, so a cut would leave the
  last showcases at zero rather than part-counted). The numbers are unverified, as for blocks:
  never an input to ranking, sources or payouts, and the admin screens call them approximate.
- What one count means: a view is a showcase half on screen, at most once per showcase and page
  visit (a page load, or a client-side visit to the page); a click is a main-button or middle-button
  click on any link inside it, so one buyer can add several clicks. Clicks can exceed views.
- Admin panel: the Showcases super list has Views and Clicks columns (last 30 UTC days, one read
  for the rows of a page through the panel relay, which checks ids, from and to strictly), and a
  showcase's page has a Performance card (7, 30 or 90 days: views, clicks, click rate). They are
  not sortable or exported (`FE-20261222-showcase-stats-list-sort`); daily chart
  `FE-20261222-showcase-stats-daily-chart`; hot counter rows under heavy traffic
  `FE-20261222-showcase-stats-hot-row`.
- Related products phase 4 (PR 7, migration `20261222200000_engagement_showcase_cart_adds`): two
  more counters on the same row, `cart_adds` and `fallback_impressions` (CHECK `>= 0`, and
  `fallback_impressions <= impressions`; column UPDATE grant added, `expected-privileges.ts`).
  Event type `cart-add` = a press of a card's add button that the cart on screen took (not confirmed by the server, so the admin calls it "cart add taps"): the buyer site sends it
  once per showcase and page view (it counts page visits that led to a basket, not units), with
  no product, cart or account. An `impression` event may carry `fallback: true` (only an
  impression may; anything else is `validation.failed`): the row was drawn from the showcase's
  fallback source, counted in `impressions` too. The admin read answers `cartAdds` and
  `fallbackImpressions` per showcase and day. Admin: Showcases list columns Shown on fallback
  (a share of views; default on) and Cart adds (optional), and both on the Performance card.
  Same rules as before: aggregate, approximate, never a ranking input.
- Job `engagement.purge-expired-showcase-counts`, daily per Market (rule `system`): rows older than
  13 months.
- Buyer web: `src/home/showcase-tracker.tsx` wraps each showcase section of the home; shown = half
  of it on screen once per page view, click = any link in it; batched and sent through the relay
  (`engagement/showcases`, cookie scope `none`, `Sec-GPC` passed on). Register:
  `FE-20261222-showcase-stats-other-pages`, `-per-page`, `-beacon-rate-class`.

## Slider PR 4.1: slide view and click counts (23 Dec 2026)

- Table `engagement.slider_counts` (migration `20261224013000_engagement_slider_counts`): one row
  per (Market, slider, UTC day, slide, width class) with `impressions` and `clicks`. Width class
  `device` is `phone` (screen under 700px, the site's phone breakpoint) or `desktop` (CHECK), the
  same two classes a slide's "Show on" uses. Same rules as `showcase_counts`: no person, cookie,
  address or user agent; CHECKs on scope and non-negative counts; grants SELECT, INSERT, UPDATE of
  the two counters and `updated_at`, DELETE (`expected-privileges.ts`). Plain ids, no foreign key:
  a slide removed from its slider keeps its numbers until they expire.
- Route `POST /engagement/sliders` (customer route population, no session or cookie read, none
  set; `default` rate class; always 204 `no-store`; closed body `{ device, events }`): 1 to 32
  events `{ sliderId, slideId, type }` (`impression` or `click`) naming at most 6 sliders
  (a page holds at most 6); identical events count once; `Sec-GPC: 1` counts nothing. Use case
  `engagement.record-slider-events` (`anonymous`, on the anonymous route list). An event counts
  only for a slide storefront answers as on the site now (`StorefrontFacade.liveSlides`, use case
  `storefront.view-live-slides`, one read per request: published, not paused, not archived, the
  slide switched on and shown or a stand-in); others are skipped without a sign.
- Admin read `GET /engagement/admin/slider-stats?ids=&from=&to=` (admin session, `no-store`), use
  case `engagement.view-slider-stats` with storefront's `storefront.slide.read`: 1 to 100 ids, at
  most 92 UTC days; one entry per asked slider in the order asked (zeros when none) with totals,
  phone and desktop, per slide (most seen first) and per day; `truncated` past 10,000 rows (sums
  are grouped in the database, so a read holds at most slides x 2 + days rows per slider).
- What one count means: a slide is seen when at least half of it is on screen, once per slide and
  page visit; a click is a main-button or middle-button click anywhere on the slide. Numbers are
  approximate (anyone can send a live slide's id): never an input to ranking, ordering or payouts;
  the admin screens say so.
- Job `engagement.purge-expired-slider-counts`, daily per Market (rule `system`): rows older than
  13 months.
- Buyer web: `src/slider/use-slide-stats.ts` in the Hero slider (only for a slider placed by a page
  module; the editor's preview never counts), batched by `src/storefront/slider-stats.ts` and sent
  through the relay (`engagement/sliders`, cookie scope `none`, `Sec-GPC` passed on).
- Admin panel: CMS > Sliders list columns "Times shown, 7 days" and "Click rate, 7 days" (one read for the list),
  and a slider's Performance tab (7, 28 or 90 days: times shown, clicks, click rate, share of clicks
  on slide 1; per slide: position, seen, clicks, click rate, phone and desktop click rate; removed
  slides summed in one row). Daily chart `FE-20261223-storefront-slider-stats-daily-chart`; orders
  after a click (not built, no buyer id) `FE-20261223-storefront-slider-stats-sales-after-click`;
  a short cache of the live slides a beacon asks `FE-20261223-storefront-slider-live-slides-cache`;
  an own rate class and hot rows follow the showcase items `FE-20261222-showcase-stats-beacon-rate-class`
  and `FE-20261222-showcase-stats-hot-row`.

## Popup upgrade PR 2.1: popup shown, used and closed counts (23 Dec 2026)

- Table `engagement.popup_counts` (migration `20261224070000_engagement_popup_counts`): one row per
  (Market, popup, UTC day, width class) with `shown`, `used` and `closed`. The rules of
  `slider_counts` hold: no person, cookie, address or user agent; CHECKs on scope, width class and
  non-negative counts; grants SELECT, INSERT, UPDATE of the three counters and `updated_at`, DELETE
  (`expected-privileges.ts`); plain id, no foreign key.
- Route `POST /engagement/popups` (customer route population, no session or cookie read, none set;
  `default` rate class; always 204 `no-store`; closed body `{ popupId, versionNo, device, type }`,
  one event per request); `Sec-GPC: 1` counts nothing. Use case `engagement.record-popup-event`
  (`anonymous`, on the anonymous route list). An event counts only when `versionNo` is the version
  storefront answers as live now (`StorefrontFacade.livePopup`, use case
  `storefront.view-live-popup`: approved, not paused, not archived, inside its window); any other
  is skipped without a sign. The numbers belong to the popup, not to one version.
- Admin read `GET /engagement/admin/popup-stats?ids=&from=&to=` (admin session, `no-store`), use
  case `engagement.view-popup-stats` with storefront's `storefront.popup.read`: 1 to 100 ids, at most
  92 UTC days; one entry per asked popup in the order asked (zeros when none) with totals, phone and
  desktop, and the same per day. At most 18,400 rows by key, so nothing is cut.
- Popup upgrade PR 3.6: storefront's popups list reads the last 7 days through its port `POPUP_STATS`;
  `EngagementModule` registers `StorefrontPopupStats`, which calls the same use case with the
  caller's context, 100 popups at a time.
- What one count means: `shown` once per showing; then at most one of `used` (the button, a middle
  click included) or `closed` (✕, "No, thanks", Esc, the backdrop, the phone sheet dragged down). A
  popup that leaves by itself (a panel opens over it, the page changes) adds neither, so used and
  closed do not add up to shown. Approximate (anyone can send a live popup's id): never an input to
  the order of popups, an approval or a payout; the admin card says so.
- Job `engagement.purge-expired-popup-counts`, daily per Market (rule `system`): rows older than
  13 months.
- Buyer web: `src/storefront/popup-stats.ts` from `src/popup/promo-popup.tsx`, through
  `POST /api/popup/event` and the relay (cookie scope `none`, `Sec-GPC` passed on). The preview of a
  popup (PR 2.3) must not report.
- Admin panel: the Performance card in the popup editor (the last 14 finished UTC days, up to
  yesterday, against the 14 days before, one read of 28 days). List
  columns come with PR 3.6; orders after a popup stay
  `FE-20261203-promo-popup-order-attribution`; own rate class and a short cache of the live version
  `FE-20261223-popup-stats-beacon-limits`.

## Privacy impact note (PIA)

Owner decisions 4 and 5 of 2026-10-18; Australian Privacy Principles (APP 1, 3, 5, 6, 11).

| Question              | Answer                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| What is collected     | Event kind, catalog ids (product, offer, variant, category), the search text as typed (normalized, max 200 characters), the time, the Market, and the account id or the hash of a random guest token. No name, email, address, IP address, user agent or device id is stored with an event.                                                                                                                                                                                                                        |
| Why                   | To show recently viewed items and better recommendations (package 1d). Not sold, not shared with a third party, no third-party pixel or SDK.                                                                                                                                                                                                                                                                                                                                                                       |
| Sensitive information | Purchases or views are never used to infer religion, diet or health (decision 5; halal is sensitive information). No code reads events to label a shopper; an explicit buyer preference or filter is the only source for that. The search text can still contain such words, so it is never logged and never leaves the module except to package 1d's own ranking.                                                                                                                                                 |
| Retention             | 12 months for a signed-in customer, 30 days for a guest (the guest cookie lives 30 days too), deleted by the daily purge.                                                                                                                                                                                                                                                                                                                                                                                          |
| Choice                | Off switch in the account (`PUT customers/me/personalization`); switching off deletes what was recorded and stops recording (recording takes the account's lock shared and the switch takes it exclusive, `engagement.lock-account`, so no event survives a racing switch-off). A guest is recorded only after accepting the behaviour cookie in the cookie bar (`Engagement-Consent: granted`). `Sec-GPC: 1` (Global Privacy Control) records nothing for anyone, sets no cookie and expires a guest cookie sent. |
| Deletion              | With the account through `forgetAccount` (to be called by customers package 5).                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Security              | Only the guest token's SHA-256 is stored; the token is only in `Set-Cookie`. Logs carry the route, outcome code, Market and correlation id only: never the body, the search text, an id of the shopper or the cookie. The app role may select, insert and delete events, never update them.                                                                                                                                                                                                                        |
| Block counts (1d-3 B) | Per storefront block and UTC day, how often it was shown and clicked: two numbers, kept 13 months. Aggregate only; no person, account, guest token, cookie, IP address or user agent is read, stored or logged, so it needs no consent and no switch (the counts are unverified and must not drive ranking, selection or payouts without an anti-abuse review), and `Sec-GPC: 1` is honoured anyway. Cannot be linked to a shopper or deleted per shopper because it holds nothing about one.                      |
| Showcase counts (ph5) | The same for each showcase (CMS > Showcases) and UTC day: views and clicks only, kept 13 months, sent without cookies (`credentials: omit`) and with nothing when Global Privacy Control is on; the route reads no session and logs neither the body nor an id. Shown to admins holding `storefront.showcase.read` as approximate totals.                                                                                                                         |
| Popup counts (popup 2.1) | The same for each popup (CMS > Popups), UTC day and width class of the screen (phone or desktop, not a device id): shown, used and closed only, kept 13 months, sent without cookies and with nothing when Global Privacy Control is on; the route reads no session and logs neither the body nor an id. Shown to admins holding `storefront.popup.read` as approximate totals. |
| Notice                | The storefront privacy policy and the account page must say what is recorded, why, for how long, and how to switch it off, before the storefront goes live (storefront design thread).                                                                                                                                                                                                                                                                                                                             |

## Follow-ups

- Package 1d: read methods on the facade (recently viewed for an account or a guest hash); only
  sellable offers of the Market are shown.
- Storefront: call the route on product, category and search pages and after a cart add; the
  account page toggle; privacy policy text (above).
- Customers package 5 (account deletion): call `ENGAGEMENT_FACADE.forgetAccount`.
- Physical model doc `docs/design/data/engagement.md` (Mojtaba), marking `search_query`,
  `account_id` and `guest_hash` as personal data.

## Review follow-ups (PR #411: Hassan GO with follow-ups, Mojtaba approved with follow-ups)

Fixed in the PR: recording runs serializable like the switch (Hassan M1); `Sec-GPC: 1` expires a
guest cookie sent (I1); `down.sql` sets `lock_timeout`.

Open, before the storefront sends real traffic:

- Hassan L1: the 30-day guest limit is enforced by the cookie's `Max-Age` only; store the issue
  time of each token hash (or put it in the token) and reissue a token older than 30 days.
- Hassan L2: a stricter rate class or a per-origin event cap for the anonymous route; every
  request without a cookie mints a token and a row.
- Hassan I2: after a switch-off and sign-out, browsing is recorded again under the guest cookie;
  say so in the privacy text, or clear the guest cookie on switch-off.
- Hassan I3: customers package 5 passes `forgetAccount` an account id from its own flow, never
  from user input.
- Mojtaba 1: partial indexes per subject (`WHERE account_id IS NOT NULL` / `guest_hash IS NOT
NULL`) instead of `(market_id, occurred_at)`, so each purge scans only its own subject.
- Mojtaba 2: purge in batches (for example 5,000 rows a unit), per-table autovacuum tuning, and a
  written volume threshold for partitioning (by subject, then by month, so purge drops partitions).
- Mojtaba 5: `kind` as `text` with the CHECK (house standard), next time the table changes.

## Account lock instead of SERIALIZABLE (flaky-test sweep, 2026-10-24)

Recording, the switch and forget-account ran SERIALIZABLE (Hassan M1). Several events of one
customer at once plus a switch-off made Postgres abort some with 40001; after three attempts the
call failed (a 500), which also showed as the flaky `engagement-behaviour.db-spec.ts` race test.
Now each of these units takes the named statement `engagement.lock-account` first: a
transaction advisory lock on `hashtext(market:tenant:account)` under class 1701, shared to
record and exclusive to switch or forget, at READ COMMITTED. M1 still holds: a record that locks
first commits before the switch's delete runs; a record after the switch reads the new setting.
Under a heavy burst for one account a wait can pass the role's `lock_timeout` (3 s); the unit then
ends as a conflict (409), where it used to fail with a 500 after three 40001 aborts.

## Shopping funnel counts for reporting (dashboards v2, phase 2)

`EngagementFacade.shoppingFunnel` (use case `engagement.count-shopping-funnel`, rule `system`):
for one window of at most 26 hours (a Market day) it counts distinct accounts with a
`product-viewed` event, of them those with an `added-to-cart` event, of them those of the accounts
the caller names (ordering's checkouts of the window, at most 5,000) that placed an order, and of
them those that paid. Guests are never counted. Only the four counts leave the module; the ids read
are not returned or logged. Access path (Mojtaba L3): `accountsWith` is one `GROUP BY account_id`
per kind over one Market day, `WHERE market_id = $1 AND account_id IS NOT NULL AND kind = $2 AND
occurred_at >= $3 AND occurred_at < $4`, served by `behaviour_events (market_id, occurred_at)` (the
day's rows of every kind are read and filtered by kind; at most 100,000 accounts per kind, else
`engagement.funnel-too-large`). Market scope only, like the other reads of the table. reporting writes
the counts once per day (`reporting.daily_engagement`), so a later switch-off or erasure deletes the
behaviour here as before and leaves the day's counts as they were. PIA: the purpose "personalization"
is extended by aggregate, non-identifying dashboard statistics of the customers who keep it on.
ordering's checkout account ids (every account that placed an order that day, including accounts
that switched personalization off or never had it on) are matched in memory against the day's
behaviour and discarded when the call ends: an account without behaviour of the day adds nothing
to any count, and none of the ids is stored, logged or returned (Hassan I2). Whether the privacy
policy's wording covers these aggregate statistics (APP 6) is for the product owner to confirm
(FE-20261125-legal-privacy-policy-aggregate-statistics).

## Zero-result searchers for reporting (dashboards v2, phase 2)

`EngagementFacade.searchShoppers` (use case `engagement.count-search-shoppers`, rule `system`): for
one window of at most 26 hours (a Market day) and up to 2,000 texts the caller names (search's
zero-result notes of the day, never typed by a person here), it counts per text the distinct
accounts with a `search-performed` event of that text, in any case, and their searches. Only texts
with at least ten distinct accounts (`MIN_SEARCH_SHOPPERS`, a constant of this module) are answered,
with the two counts; ids are not returned or logged. Guests are never counted. Access path:
`searchPairs` is one `GROUP BY search_query, account_id` over the day,
`WHERE market_id = $1 AND tenant_id = $2 AND account_id IS NOT NULL AND kind = 'search-performed' AND occurred_at in the
window AND LOWER(search_query) IN (LOWER($texts))` (Prisma `mode: 'insensitive'`), served by
`behaviour_events (market_id, occurred_at)`; at most 100,000 pairs, else
`engagement.search-too-large` (reporting then skips the day; a day still over the cap when it leaves
reporting's 28-day look-back is lost, Mojtaba 7). A covering partial index for this read, built when
one Market passes 2 million events a day or the statement passes 5 s, is
FE-20261125-engagement-search-pairs-covering-index. The `searches` count is every search of the text
by these accounts that day, including ones that found something (Hassan I3). PIA: the search text now leaves the module in one aggregate form: a
text the storefront search found nothing for that at least ten distinct customers searched on one
day, with counts, written once by reporting (`reporting.daily_zero_result_searches`). This amends
the line "never leaves the module except to package 1d's own ranking" above; search itself notes
only texts without a person (no `@`, web address or five digits), and reporting's row survives a
later opt-out as an aggregate.

## Buyer site wiring: product views and personal showcases (showcases phase 5, 22 Dec 2026)

- The product page reports `product-viewed` (product id only) through the buyer site's relay, `POST /api/engagement/events`, and only when the site's own `sf-consent` cookie says Personalization was accepted and the browser sends no Global Privacy Control. The relay passes the Market's session and `__Host-engagement-guest-<market>` cookies (scope `engagement`, never the cart's), passes `Sec-GPC`, and adds `Engagement-Consent: granted` itself from `sf-consent`; a consent header the page sends is dropped. Only the engagement guest cookie may come back (a session or cart cookie in the answer is dropped).
- Personal showcases (`for-you`, `recently-viewed`): the shared `search/showcases` answer keeps a place with the look only (`personal: true`, no cards). The site fills it on the server while the page streams (`GET search/showcases/:id/personal`, past the page-read cache, the page itself is `private, no-store`), sending only the session and engagement guest cookies, with the same consent and GPC rules; a guest with no engagement cookie gets no read. A buyer who may get cards (consent, no GPC, a session or engagement guest cookie) gets the place of one row kept as an empty block (`.sc-wait`, no title, so no heading appears and vanishes) while the cards load, so the page does not jump; anyone else gets no place and no read. When the API then shows nothing, the kept place goes (the one shift left, rare). Every storefront page was already rendered per request (the CSP nonce, src/security/storefront-csp.ts; the product page's reads also call `headers()`), so reading `cookies()` there changes neither caching nor what search engines get (no consent cookie: no recorder).
- Deferred: FE-20261222-web-behaviour-other-events (category views, searches, add-to-cart).
- SameSite and CORS: the browser never calls the API directly. The relay is same-origin only for a POST (`Sec-Fetch-Site: same-origin` and the host's own `Origin`) and adds no CORS headers; the engagement guest cookie stays `__Host-`, `Secure`, `HttpOnly`, `SameSite=Lax`, so another site can neither send an event as the buyer nor read the answer. The personal read is server to server.

## Counts of the guest sign-up popup (guest sign-up PR 1.2, 2026-12-25)

- Table `engagement.sign_up_counts` (migration `20261225186750_guest_sign_up_measurement`): one row per Market,
  UTC day, comparison group (`arm`, `A` or `B`) and screen class (`phone`, `desktop`), with six counters: `reached`,
  `shown`, `closed`, `code_requested`, `code_confirmed`, `account_created`. No person, address, session, cookie or
  popup is in it. Kept 13 months (job `engagement.purge-expired-sign-up-counts`).
- `POST /engagement/sign-up-steps` takes exactly `popupId`, `versionNo`, `arm`, `device` and `step` (`reached`, `shown`,
  `closed`, `code-requested`, `code-confirmed`, `account-created`). It always answers 204 with `no-store`, counted or
  not. An unknown field or value is a 400. No session or cookie is read.
- A step counts only for the version of a **sign-up form** that is live now in this Market
  (`StorefrontFacade.livePopup`, field `signUpForm`).
- `Sec-GPC: 1` counts nothing, here in the API too, whatever the site does.
- `EngagementFacade.signUpGuests` (PR 3.1b, key `storefront.popup.read`) answers the `reached` total of each group for a
  span of days: how many browsers joined it. Only reporting's result card reads it.
- The numbers are what browsers say, so anyone can add to them; edge bot control is the defence
  (FE-20261129-edge-waf-bot-control). They pay nobody and decide nothing. The accounts themselves are counted from
  identity (`docs/modules/reporting/notes.md`, "Guest sign-ups").
- The site (PR 1.3): group B gets no popup and records `shown` and `closed` virtually, at the moments group A
  would. `/api/popup/sign-up-step` passes a step on with no cookie, and answers itself with `Sec-GPC`; the page then
  sends nothing either. The group is a random `A` or `B` in localStorage, at most 90 days, never an id.
