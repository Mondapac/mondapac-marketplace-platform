# reviews: buyer reviews and ratings, package 1 (backend core)

Speed mode (CLAUDE.md): no G1/G2 or design document. This note records the owner's decisions
(hand-off `reviews-package1.md` in the Project, outside the repo; Persian design
`reviews-ratings-design-fa.html`, sections 3 to 6, 9 and 13; build approved 2026-10-26) and what
the code does.

## Owner decisions (binding)

- N1 Only verified buyers: the account owns a seller order whose fulfilment is `delivered`.
  Refunded orders may review. Eligibility is asked of ordering at write time through
  `ORDERING_FACADE.myDeliveredSellerOrders` (added in this package, rule `own-resources`, at most
  200 seller orders, newest delivery first) and of catalog (`offerSellUnits`) for offer to
  product. Nothing is copied into the `reviews` schema.
- N2 Product review: rating 1 to 5, title and body optional. Seller rating per seller order:
  satisfaction 1 to 5, asDescribed, arrivedOk, a reason code only when it did not arrive ok. Lengths
  are Market config (AU 120 and 2000).
- N3 Product stars aggregate on the product across sellers; each review keeps `offer_id` and
  `seller_id` of the latest purchase for the "Bought from" label.
- N4 Windows are Market config `reviews.reviewWindowDays` (AU 60, from delivery) and
  `reviews.editWindowDays` (AU 30, from the first submit). The author may delete at any time. One
  review per (market, account, product): a later purchase of the same product answers
  `purchase-recorded` and only moves the label and `last_purchase_at`. One seller rating per seller
  order. A review the author deleted can be written again on the same row (`resubmitted`).
- N5 No text, or a clean text: published at once. Any automatic-check hit: `held` with signal codes.
- N6 Seller replies: the table exists, no endpoint (package 4).
- N8 A product summary is shown from the first review. The seller summary returns `count`,
  `minimumCount` (AU 10) and `meetsMinimum`; the web decides. `SELLER_RATINGS_SHOWN` is untouched.
- N10 The author's short name is read at read time and never stored (see open question 1).
- N11 `ReviewsFacade.detachAuthor(accountId)` drops the author link and keeps the rating and text
  as "Former customer". Identity has no account-deletion event today, so nothing calls it yet.

## The switch is runtime (live settings since reviews v2 phase 0)

There is no `reviews.enabled` in Market config. Since reviews v2 phase 0 the state and the
review rules an admin may change are live Market settings of the settings module
(docs/modules/settings/notes.md, "Buyer reviews"), read through its facade by
`application/market-switch.ts` (`activeSettings`), which lays them over Market config:

- `reviews-status`: `off` (default, no row) and an unknown value answer `reviews.disabled` (404)
  to every read and write; `read-only` shows what is published and refuses every write (a buyer
  may still delete their own review); `internal` is open to platform admins, the system actor and
  team buyers only (the "Team" customer group, wired in PR 1b; until then no buyer); `on` is open.
- `reviews-emergency-stop` on: `reviews.disabled` to every read and write; nothing is deleted and
  moderation goes on.
- `reviews-product-reviews` / `reviews-seller-ratings` off refuse that write only;
  `reviews-seller-reply` / `reviews-seller-report` off refuse the store's reply or report.
- `reviews-hide-disputed-illness` (on) and `reviews-disputed-illness-check-hours` (48, 1 to 168): see
  "A disputed review about illness" below. Off, such a dispute is an ordinary report.
- `reviews-publish-mode`: `publish-clean` (today's rule), `hold-text` (every review with a title or
  text is held), `hold-all`; an edit is held the same way. Never by stars.
- `reviews-check-*` off: that text signal is not raised on a buyer's review; a store's reply still
  runs every check (it is refused, not held).
- Windows, lengths, thresholds and the daily cap: the stored value, else Market config.

Live settings that cannot be read are `reviews.unavailable` (fail closed). The read opens its own
unit, so the in-unit re-check of the old switch is gone: a change, the emergency stop included,
takes effect from the next request (a write already past its check completes). The summary-rebuild job does nothing while the status is `off`. The old routes
`GET`/`PUT /reviews/admin/settings`, the step-up action `reviews.settings.change` and the table
`reviews.market_settings` are removed (migration `20261205200000_reviews_live_settings`); the old
audit action `reviews.market-status.changed` stays registered for its rows.
`reviews.settings.view` still guards the dashboard counts; `reviews.settings.manage` has no route
left.

## Automatic checks (pure domain, `domain/text-checks.ts`)

Signals: `profanity` (Market config `reviews.autoChecks.blockedTerms`, whole words, compatibility-folded and
lower case), `phone-number`, `email-address`, `web-address`, `street-address`, `markup`
(HTML or script), `repeated-text` (a character run, or one word making up too large a share of
the words). The text is never logged, audited, evented, put in a signal row or in a failure body:
`moderation_actions` and `review_signals` carry codes only.

## Anti-abuse

- Daily limit: counted from the author's own rows in the insert-only log (submit, edit, delete) plus seller ratings, so delete-and-resubmit and edits are limited too. Submit, edit and rate are refused at the limit; a delete never is, and a buyer at the limit still gets the real answer for a review that exists. It is a soft limit: the count and the insert share one READ COMMITTED unit, so parallel requests of one account can overshoot by the number in flight.
- Refused: a member of the seller (`SellerAffinity`, `reviews.own-store`); more than
  `maxSubmissionsPerAccountPerDay` reviews plus ratings in 24 hours (`reviews.rate-limited`, 429).
- Signal, not refuse, for the same address or payment fingerprint as the seller: built in package 5
  (see "Package 5" below).

## Tables (schema `reviews`)

`product_reviews`, `seller_ratings`, `review_replies`, `review_reports`, `moderation_actions`
(insert-only: update, delete and truncate are refused by trigger for every role),
`review_signals` (insert-only), `rating_summaries` (rebuilt, never the source of truth).
(`market_settings`, the old switch, was dropped in reviews v2 phase 0.) Every row has `market_id` and `tenant_id`; ids of other modules are plain
UUIDs with no key to another schema. Composite market-scoped keys tie replies, reports and the
log to their review inside the schema. Reviews and ratings are never deleted (trigger); the
application role may change only the columns granted. The migration and `down.sql` are in
`prisma/migrations/20261026100000_reviews_core`.

Product summaries are refreshed by the write that changes a review (recomputed from the
published source rows with a group-by, not incremented); seller summaries only by the job and repaired by the worker job
`reviews.rebuild-summaries`, every `reviews.summaryRebuildMinutes` (AU 1440, daily; the smallest of the hosted Markets). Product summaries are also refreshed on every review write; seller summaries only by this job. The job lists the subjects once, rebuilds them in batches of 100 (one short unit each) and writes only the rows whose numbers changed.

## HTTP

Buyer (own resources, refused in acting-as): `GET /reviews/me/to-review`, `GET /reviews/me`,
`POST /reviews/products` (201, or 200 for `purchase-recorded`), `PATCH /reviews/products/:id`,
`DELETE /reviews/products/:id`, `POST /reviews/seller-orders/:sellerOrderId/rating`.
Public (anonymous, reasons in `http-reachable-anonymous-system.json`):
`GET /reviews/products/:productId` (published only, newest first, `stars` filter, keyset cursor,
page size from Market config; `sort=helpful` is refused until helpful votes exist),
`GET /reviews/products/:productId/summary`, `GET /reviews/sellers/:sellerId/summary`.
Admin: the settings are the settings module's routes (`settings/admin/reviews`, step-up
`settings.reviews.change`). Bodies and queries are closed (an unknown field is a 400).

## Package 2: admin moderation queue

Routes under `/reviews/admin/moderation` (admin host, English LTR panel at `/reviews/moderation`):
`GET` queue (tabs held, reported, actioned; keyset cursor; counts), `GET :id` one review with
report reasons and history, `POST :id/{publish,hide,restore,remove}` and `POST :id/dismiss-reports`.
Permission `reviews.moderation.queue`. It is named so it is not a `.view` key: the Viewer role
would otherwise get it automatically (open owner question, Viewer role). Moderation works whether
the review switch is on or off.

- Publish, hide, restore and remove each need a fresh step-up proof of the one action
  `reviews.review.moderate`, spent once inside the unit of work. Dismissing reports needs none.
- `moderation_actions` is insert-only and holds the moderator id and a reason code, never text.
- Daily cap: the write flow takes advisory lock class 1703 (`reviews.lock-account`) before counting
  the account's submissions of the day, so two parallel submits cannot both pass. Moderator
  publish rows do not count against the author's cap.
- Own store: `identity.ownAccountTiedToSeller` answers a boolean (same normalised email between
  the customer and an active member of the seller). The reviews module fails closed if it cannot answer.
- Switch stays OFF. Real use still needs the review policy text and the Viewer-role decision.

## Open questions for the owner

1. (Answered, reviews v2 phase 2) The public short name comes from `identity.reviewerShortNames`
   (rule `anonymous`, in-process only): "Maryam R." (first word cut at a few characters plus the
   last word's initial), never the full name, address or status. `IdentityReviewerNames` is bound
   to `REVIEWER_NAMES`; reviews asks only for authors of published, non-anonymous reviews. A
   failure or a nameless account shows "Verified buyer".
2. Seller team membership: identity keeps one population per account, so a customer session is
   never a team member and `StructuralSellerAffinity` answers "not tied". A person with a
   customer account and a seller account on the same email is not caught; that needs an identity
   query that does not exist. Swap `SELLER_AFFINITY` when it does.
3. Step-up for the admin switch: identity has no admin step-up primitive yet (only seller step-up
   actions exist), so the routes are protected by the permission, the protected key and audit
   only; the same known gap as the wallet switch. Add `@RequiresStepUp` when admin step-up lands.
4. Account deletion has no event or hook in identity; `detachAuthor` is ready for it.

## Package 5 (1 Nov 2026): helpful votes, overlap signals, rating totals

All of it sits behind the reviews Market switch (off). Mock data is synthetic and lives only in test
fixtures and the DB specs, on both Market fixtures (AU and ZZ); nothing is seeded into a real database.

- **Helpful votes:** `PUT` and `DELETE /reviews/products/:publicId/helpful` (signed-in buyer, CSRF,
  `no-store`). A vote is on a PUBLISHED review only, once per account (a repeat is the same answer), not
  on your own review (`reviews.own-review`, 403), not by a member of the seller (`reviews.own-store`),
  and at most `maxHelpfulVotesPerAccountPerDay` (AU 200, ZZ 3; over it the vote is rolled back,
  `reviews.rate-limited`). Table `reviews.helpful_votes` (insert and delete only; an update is refused);
  `product_reviews.helpful_count` is kept exact by database triggers in the same transaction, and the
  the application role holds a column grant on `helpful_count` because the triggers run as the invoker; a guard trigger (`pg_trigger_depth() < 2`) refuses any direct write, and a review is born with 0. A vote is never shown with its
  voter. `detachAuthor` deletes the votes of the deleted account. The public list shows `helpfulCount`
  and takes `sort=helpful` (keyset on helpful count, published time, id; partial index
  `product_reviews_public_list_helpful_idx`).
- **Overlap signals:** `same-address-as-seller` (ordering decides, with at least two shared address fields after folding case
  and spacing) and `same-payment-fingerprint`. A signal only: it holds the review for a moderator like
  the other submit signals and is recorded on seller ratings, and never refuses a buyer. The port `SellerOverlapSource` returns only two yes or no answers
  (`sameAddress`, `samePaymentFingerprint`); the comparison is made in ordering and payments. **Open:** ordering and payments publish no such comparison yet,
  so the bound source is `UnavailableSellerOverlap` (answers "cannot say", no signal). Wiring it is a
  follow-up with ordering and payments; reviews never receives an address or card detail.
- **Rating totals for search:** facade `productRatingTotals` (rule system, at most 1000 per page, from
  the rebuilt summaries). Search copies them (see docs/modules/search/search.md).
- **UI follow-ups (not in this package):** packages 2 and 3 are not merged. The review list should show
  the vote button and `helpfulCount` (vote state per viewer needs a small read for "did I vote", not
  built), and the admin queue should show the overlap signals on a held review.
- **Still open from the older list:** look-alike letters in contact checks (UTS #39), a very short
  paid-to-delivered time on pickup, many reviews of one seller from fresh accounts, notifications,
  photos, seller replies (package 4).

## Privacy and moderation notes (after the Opus review)

- **A disputed "made me sick" review** (lawyer answer 15, 26 Dec 2026) is hidden until a person has checked it:
  see "A disputed review about illness".
- The moderation log never holds the author's account id (`actor_account_id` is null for submits,
  edits, deletes and automatic holds; only moderators, package 2, are recorded by id), so deleting
  the account (`detachAuthor`) removes every link (N11).
- The author may delete a review in any status (N4), including one a moderator hid or removed: the
  text is cleared and the log keeps the earlier status. Such a review cannot be written again
  (`reviews.already-reviewed`).
- Public reads show `publishedOn` and `editedOn` as a UTC day, never an exact time. The public
  review id is a random UUIDv4 (`product_reviews.public_id`, made by the database); the internal
  UUIDv7 `id` stays in the author's own views only. The public list cursor is the public id of the
  last review shown: it carries no time, and an id that is not a review of that product is a 400.
- The seller summary returns only `count`, `minimumCount` and `meetsMinimum` until the seller has
  the Market minimum of rated orders (the averages, histogram and shares are null), and the write
  path never refreshes it: only the job does, so a poller cannot read one rating from one change.
- N11 reaches the order ids too: `detachAuthor` also nulls `product_reviews.last_seller_order_id`
  and `seller_ratings.seller_order_id` (ordering still ties those orders to the person). NULL
  order ids do not collide on the one-rating-per-order key; a CHECK keeps them set while the
  account link is set.
- A switch that cannot be read fails closed: `reviews.unavailable` (503), never read as "off". An unexpected database error that is thrown is a 500.

## Indexes

The public list of one product reads two partial indexes `WHERE status = 'published'`
(`product_reviews_public_list_idx`, and `_rating_idx` with the star filter); they are hand-written
in the migration because Prisma cannot declare them. The ordering read for reviews uses
`ordering.order_lines (market_id, seller_order_id)`, built CONCURRENTLY in its own migration
`20261026110000_ordering_order_lines_seller_order_index`. The seller index on `product_reviews`
and the plain `review_reports` index were dropped (no reader in package 1; add back with the
package that needs them).

## Review nits left as notes

- Settings: two admins switching at once can write a duplicate audit row (no row lock on the
  switch); take `SELECT ... FOR UPDATE` when the moderation package touches it.
- A moderator `hold` (package 2) must also block delete-and-resubmit, as `hidden` and `removed` do.
- Contact-detail checks do not fold look-alike letters (Cyrillic, Greek); add a UTS #39 skeleton in a
  package 5. Package 5 should also signal a very short paid-to-delivered time on pickup and many
  reviews of one seller from fresh accounts.
- Deleting a `removed` review clears its text; ask whether removed text must be kept for a period.
- No database guard on status moves or on `account_id` changing to anything but NULL (the
  application enforces both); consider a BEFORE UPDATE trigger like the wallet's.
- `review_reports` allows many rows with a NULL reporter (NULLs are distinct); decide in package 2
  (`NULLS NOT DISTINCT` or a partial unique index).
- The repair job could rebuild only subjects touched since its last run instead of listing all.

- Street-address patterns (English and Japanese suffixes) are constants in the domain; move them
  to `reviews.autoChecks.addressSuffixes` in Market config before a non-English Market launches.
- A database CHECK failure puts the failing row (title and body) in the Postgres error DETAIL.
  Config bounds match the CHECKs today; if they ever diverge, catch and re-throw a code-only
  error in the repository writes. Confirm the global exception filter never logs Prisma details.
- `GET /reviews/me` returns at most 100 reviews and has no cursor.
- `myDeliveredSellerOrders` returns at most 200 seller orders, newest delivery first; a buyer with
  more than 200 deliveries inside the window loses the rest.
- Delete then resubmit resets `created_at`, so the edit window restarts (bounded by the review
  window). Confirm with the owner that "first submit" in N4 allows this.
- Two reviews of one product written at once can leave the summary short by one until the repair
  job runs; the summary is never the source of truth.
- Spec deviations to acknowledge in the PR: no admin step-up on the switch, no public short name
  (N10), structural-only own-store check (open questions above).

## Out of scope in this package

Any UI, the admin moderation queue, seller reply endpoint, notifications, search ranking, photos
and helpful votes.

## Package 3: buyer web pages (apps/web)

Owner approved the build 2026-11-01. Everything is behind the runtime switch above: while it is
`off` the API answers `reviews.disabled` (404) and the web draws nothing about reviews.

- Product page: a "Customer reviews" section (stars summary, five-row chart that filters the list,
  published reviews newest first, "Show more"). Server-read by `src/reviews/reviews-source.ts`;
  the filter and "Show more" go through the site's own `app/api/product-reviews/[id]` route (the
  session relay drops query strings, and these reads are anonymous). Text is shown as plain text.
- "Bought from" is resolved from the product's own offers (seller id to store name); a seller who
  no longer offers the product leaves the label out. The public body has no seller name.
- Reviewer names: the page shows what the API sends: the short name ("Maryam R."), or "Verified
  buyer" for an anonymous author, a nameless account or a failed name read.
- Account: `/account/reviews` (not in the account menu yet: the switch is runtime and the menu is
  static; Orders shows a "N waiting for your review" link when the switch is on). Lists what waits
  for a review, the review form (stars, title, text, "show me as Verified buyer"), edit and delete
  of the buyer's own reviews, and the seller-order rating (satisfaction, as described, arrived ok,
  optional reason). Product and seller names come from the account's orders.
- Relay: GET `reviews/me`, `reviews/me/to-review`; POST `reviews/products`,
  `reviews/seller-orders/:id/rating`; PATCH and DELETE `reviews/products/:id`. PATCH is a new method
  for the relay and the `/api` route. Admin and public reads do not cross.
- Messages are in `messages/en.json` (`reviews`); the layout uses logical CSS properties only, so
  a Persian catalogue (W3) needs no other change. Review text carries `dir="auto"`.
- Length limits are Market config in the API; the forms do not hard-code them and show the API's
  field refusals.
- Not in this package: seller rings on the seller page (`SELLER_RATINGS_SHOWN` stays false), the
  "Top rated" sort and card stars (package 5), seller replies (package 4), helpful votes, photos.
- Agent reviews (Hassan, Reza) of the PR are folded in: the site list route answers 404 only for
  "off", 429 with `retry-after` for a throttle and 503 for a fault, all `no-store`; author names sit
  in `<bdi>`; averages and percents use the language's number format; a saved form leaves a page
  notice; a failed star filter goes back to the earlier filter.
- Differences from design section 7, on purpose: the star chart filters the list instead of the
  "With text / 1-2 star" chips, and one review count is shown (the API has no separate rating
  count). A hidden review shows "Not shown" only: the API does not return the reason yet.

## Package 4a: the seller's side of the API (backend)

- New seller permissions, not protected: `reviews.seller.view`, `reviews.seller.reply`,
  `reviews.seller.report`. Routes under `reviews/seller`: GET list, POST and PATCH
  `:reviewId/reply`, POST `:reviewId/report`. Writes are refused in an acting-as session.
- A seller sees only its own published reviews and an order reference (the seller order id); never
  the buyer's name, email or address. One reply per review (unique key, so a race makes one row).
  Editing a reply is allowed for `reviews.replyEditWindowDays` (default 7) after it was written;
  `reviews.replyMaxLength` defaults to 2000. Both are Market config.
- A reply goes through the same text checks as a review (contact details, links, markup, the
  Market's blocked words). Unlike a review it is refused, not held: a reply has no queue.
- A report stores a reason code from a closed list (`personal-information`, `abusive`, `irrelevant`,
  `not-a-purchase`, `extortion`) in `review_reports`, one per team member; it opens the existing
  "reported" tab of the admin queue. The seller can never hide or remove a review.
- A review moves to another seller when the buyer buys the product again from someone else. The
  earlier seller's reply (and, when the author deletes and writes the review again, every published
  reply) is then set to `superseded` (kept as history, never shown or edited) and
  the new seller starts clean; a seller only ever reads and edits its own reply. The one-reply
  rule is "one published reply per review" (partial unique index, migration
  `20261101230000_reviews_reply_per_seller`). Open question for the owner: keep the old reply
  instead? Clearing is the safe default. Hidden and
  removed replies are a moderator's decision and are never superseded. A reply is written or edited
  only after the review row is locked, so it cannot slip in beside a concurrent move.
- Reply max length is capped at 2000 in Market config, matching the table CHECK.
- Not in 4a: the public reply under a review on the product page (package 3 list), notices for the
  seller, buyer and admin (4b), the seller panel screens (4c), the daily digest, appeals.

## Package 4b: events and in-app notices (seller and admin)

- Reviews now has an outbox (`reviews.outbox`, migration `20261102000000_reviews_outbox`) and
  publishes six events, written in the unit of the change: `review-published`, `review-held`,
  `review-hidden`, `review-restored`, `review-reported`, `delivery-problem-flagged`. Payloads are
  ids and the star count only; never a title, text, name or reason text. A review has no version
  counter, so each event is its own aggregate at version 1 (the moderation action, report or rating
  id, or a fresh id); nothing orders two events of one review.
- When they are written: a new or restarted review that passes the checks (published) or is held
  by them (held); an edit that sends a visible review back to the admins (held, once); an admin
  releasing a held review (published); an admin hiding or removing a visible review (hidden) or
  restoring one (restored); a seller's first report of a review (reported); a seller rating whose
  "arrived in good order" answer is no (delivery problem). Hiding a held or hidden review is no news
  to the seller and writes nothing.
- Notifications turns them into in-app notices (ids only, no review text, no buyer):
  seller `seller.review-posted` (with the stars), `seller.review-hidden`, `seller.review-restored`,
  `seller.delivery-problem`, shown to members holding `reviews.seller.view`; admin
  `admin.review-held` and `admin.review-reported`, shown to admins holding
  `reviews.moderation.queue`.
- Not in 4b, and why: the buyer's notices (published, held, hidden, the seller's reply) need a
  customer audience in the notice store, which does not exist; the admin "surge" and "not arrived OK
  threshold" notices need a counting job and a Market threshold; the day-2 and day-7 review-request
  email waits for the brand name, ABN and the Spam Act wording; the optional daily digest. The reply
  event is not written until the buyer notice exists.
- Delivery-problem notice (owner decision 2 Nov 2026): the event and the notice carry the seller only,
  never the order, so the seller cannot tie a "not in good order" answer to one buyer.

## Seller Reviews list: saved filters (rule 14)

The seller Reviews super list registers `seller.reviews.list` with `lists` (`registerLists('reviews', ...)`, `application/saved-filter-list.ts`), so its saved filters use the generic routes `lists/seller/saved-filters`. One set per store, guarded by `reviews.seller.view`; sharing a filter with the store needs the new unprotected seller key `reviews.seller-saved-filter.share` (no default role lists it; the Seller Owner holds every seller key). The document is closed and read by the list's own selector parser (so a shared filter can always be applied): `v`, `view`, `q`, `reply`, `minRating`, `maxRating`, `within` (7, 30 or 90 days), `sort`, `direction`; page keys and anything else are refused. No migration (the list key CHECK is a pattern); the key is added to the lists audit vocabulary and its snapshot.

### Market review counts for the admin dashboard (dashboards v2, phase 2)

Facade `marketReviewCounts` (use case `reviews.count-market-reviews`, key `reviews.settings.view`,
a platform admin acting as themselves; `reviews.disabled` while off): for each of at most 4 windows
`[from, to)` the reviews of the whole Market published in it, their star sum and how many of each
rating, counted by status now (like the seller health feed). One grouped read per window by
`(market_id, status = 'published', published_at)`, served by the partial index
`product_reviews_market_published_idx` (migration 20261125101500; plain CREATE INDEX with the
5 s lock and 60 s statement timeouts of the other reviews indexes). Counts only: no text, author,
product or seller leaves the module. The reporting module asks for the last 30 Market days and
the 30 before.

## Reviews v2 phase 0, PR 1b: the rest of the live settings

Owner decisions of 5 Dec 2026 (settings proposal section 2; PR 1a had the first 23 settings). The
settings module stores them (`docs/modules/settings/notes.md`); reviews reads them through
`SETTINGS_FACADE.reviewsSettings` and `reviewsBlockedWords`, and fails closed when either is
unreadable.

- Content: `reviews-title-mode` (`optional|required|none`), `reviews-text-mode`
  (`optional|required-low-stars|required`), `reviews-title-min-length` and `reviews-body-min-length`
  (0 = none). Title `none` refuses a title sent; `required` asks a title of every review.
  On edit a refusal applies to the fields sent, a "required" rule to the merged review.
- Who may review: `reviews-refunded-orders` and `reviews-pickup-orders` (default on: the rule of N1).
  Ordering's `myDeliveredSellerOrders` now gives `pickup` and `refundedOfferIds` (an offer with a
  line in a refund that has not failed; a shipping-only refund gives back no offer). Off, a refunded
  offer is not reviewable, a seller order with any refunded offer cannot be rated, and a Pickup order
  neither.
- `reviews-anonymous` off refuses `anonymous: true` (validation code `not-allowed`).
- Seller rating questions `reviews-question-as-described`, `reviews-question-arrived-ok` and one
  switch per reason. A question that is off is not asked: an answer sent to it is ignored and stored
  as NULL (`seller_ratings.as_described`/`arrived_ok` nullable; migration
  `20261206000000_reviews_settings_more`); a reason must be one that is offered. The seller summary
  counts the answers per question (`as_described_answered`, `arrived_ok_answered`), so each share is
  of the answers given. The delivery-problem event is raised only on an explicit "no".
- Blocked words: the profanity check uses Market config's list plus every live admin word, of any
  language (a review may mix languages).
- Internal only: `TEAM_ACCOUNTS` asks the customers facade `isOwnGroupMember` (rule own-resources:
  the buyer asks about themselves) for the group in `reviews-team-group`; `none` means no team
  account, so `internal` is closed like `off`.

## Phase 4 of reviews v2 (6 Dec 2026): trust signals

- Look-alike letters: `text-checks.ts` folds a short list of Cyrillic and Greek letters to Latin (`skeleton`) and
  reads O/o and l/I/| between digits as 0 and 1 (`digitSkeleton`) before the markup, email, web and phone checks. The
  stored text is never changed. Account deletion already reaches `detachAuthor` through customers (the older note
  "nothing calls it yet" is out of date).
- `delivered-too-fast`: ordering's `DeliveredSellerOrder` now carries `paidAt`; a delivery within 300 seconds of payment
  raises the signal on a product review (held) and on a seller rating (recorded only).
- `burst-of-new-reviewers`: 20 or more other accounts whose first-ever review or rating was for this seller in the last
  24 hours hold the next review (`countFirstTimeReviewersOfSeller`, counted in the submit unit). The numbers are
  constants, see FE-20261206-reviews-burst-threshold-setting. The burst check applies to product reviews only, not to seller ratings. It reads `product_reviews` and `seller_ratings` by seller and time without a dedicated index; add (market_id, seller_id, created_at) with CREATE INDEX CONCURRENTLY if it shows in slow queries.
- Still open: a real same-address and same-card answer from ordering and payments (the bound source is still
  `UnavailableSellerOverlap`; payments keeps no card fingerprint), admin alerts for a burst and for a high share of
  "did not arrive ok" per seller.

## Reviews v2 phase 1, PR 1 (6 Dec 2026): reply, helpful and sort on the product page

- The public list (`GET reviews/products/:productId`) now carries each review's `reply`: the shop's
  one published reply (`sellerId`, `body`, `repliedOn`, `editedOn`, days only, UTC), or null. A hidden,
  removed or superseded reply is never read. No new route, no schema change.
- The product page shows the reply under its review ("Reply from <store>"), a Sort by control (Most
  recent / Most helpful, through `/api/product-reviews/:id?sort=`) and a Helpful button. The button
  is for a signed-in buyer (relay: `PUT` and `DELETE reviews/products/:id/helpful`); a guest sees the
  count and a sign-in link. The public list does not know who the caller is, so the button starts
  unpressed: a press for a vote that exists keeps it (the server is idempotent) and shows the true
  count; the next press takes it back. Reading the caller's own votes is a possible later step.

## Reviews v2 phase 1, PR 2 (6 Dec 2026): stars on cards, menu link, hide reason, Review policy

- `GET reviews/product-ratings?ids=` (public, 1 to 48 product ids): average (hundredths) and count
  of the products that have a published review; others are left out. Reads the stored summaries in
  one query. The storefront asks through `/api/product-ratings`; each card shows "4.5 (12)" with the
  stars (`CardStars`), nothing without a review or while reviews are off. The asks of one moment
  travel as one request, kept a minute in the browser; "off" is remembered too.
- `GET reviews/me` carries `hiddenReason` on a review a moderator hid or removed: the code of the
  latest moderator hide or remove action, only when it is on the closed hide or remove lists (never
  a system action, never text). The account page words it ("We took this review down because ...")
  and links to the policy. A held review still shows no reason.
- The account menu (rail, phone drawer, phone list) has Reviews after My stores, only while reviews
  are open for the buyer (the buyer's own to-review read answers; 404 hides it).
- `/review-policy` is a page of the storefront (words in the message catalogue `review-policy`),
  linked from the product reviews section and the footer. The v2 design called for an editor page;
  that is recorded in the future-enhancements register (reviews-policy-page-in-editor). The words
  need john's approval before real buyers see the switch on.
- Review policy text approved by john on 7 Dec 2026 (13 sections, no fixed day numbers: the
  windows are live settings and the buyer sees the dates on the order). The page is now the
  Content › Pages system page `review-policy` (template `system.info`, not legal): a published
  version is shown and translated like the footer pages (`page.review-policy.*`); until then the
  route shows the approved text from the catalogue (`src/reviews/policy-sections.ts` lists its
  keys), never "coming soon". A failed read shows "didn't load". Lawyer review before real buyers:
  FE-20261207-reviews-policy-lawyer-review.

## Reviews v2 phase 2 (seller rings, Top rated)

- Seller page rings (web): `loadSeller` reads `GET reviews/sellers/:id/summary` and shows the three
  rings (Satisfaction, Arrived OK, As described) only when the API says `meetsMinimum` (AU: 10 rated
  orders) and all three shares exist. Reviews off (404) or any fault shows no rings.
  `SELLER_RATINGS_SHOWN` is now `true`; "Arrived OK" is the share that arrived OK (it was labelled
  "On time" in the sample design).
- "Top rated" order: web offers it in the live search only while `TOP_RATED_SORT_SHOWN` (off) is
  true. It sends `sort=top-rated`, which the API refuses until the Market's `search.ratingBoost`
  is enabled, so john turns on `ratingBoost.enabled` in the Market config and the web switch
  together (with the reviews switch on).
- Admin alerts (phase 4, PR 2): event `reviews.seller-review-alert-raised.v1` (`sellerId`, `alert` = `burst` | `arrival-problems`)
  becomes the admin notice `admin.seller-review-alert` for admins with `reviews.moderation.queue`. `burst` is raised by the
  review that makes the count of other first-time reviewers reach exactly 20 (later ones are held but silent).
  `arrival-problems` is raised by the summary rebuild when a seller's share of "did not arrive ok" answers crosses 20% with at
  least 10 answers (compared with the stored summary before the rebuild, so once per crossing). The limits are constants in
  `domain/seller-overlap.ts`; see the FE register for making them settings.
- Same-address signal: not built; it must be an asynchronous system-actor check, see FE-20261206-reviews-same-address-as-seller-signal.

## A disputed review about illness (lawyer answer 15, 27 Dec 2026)

A published review that says a product made someone sick, and that the shop reports with the reason
`illness-disputed`, is hidden (`held`) until a moderator has checked it. Every other report leaves the review up.

- **Against misuse** (`domain/disputed-illness.ts`): the title or text has to hold one of the Market's illness
  words (`reviews.illnessTerms` in `config/markets/<Market>.json`; none = nothing is hidden); the shop never
  decides; a text that a moderator let stand after a dispute is not hidden again, by any member of the shop,
  until its author changes the words (new stars, tags or photos do not count: the log's reason `author-same-text`,
  `photo-*`). One shop's disputes hide at most `reviews.maxDisputedHoldsPerSellerPerDay` reviews in 24 hours. A
  dispute without such a word, or beyond the limit, is an ordinary report. The words are phrases on purpose:
  "sick" alone would also hide "sick of this shop".
- **It cannot be forgotten**: `product_reviews.check_due_at` (now plus the hours of the setting; only on a held
  review, by a CHECK constraint) feeds the admin task `reviews.disputed`, overdue once the time has passed.
  Nothing publishes or removes the review by itself. An author who deletes the review while it waits and writes
  about illness again gets a held review with a new time, not a way round the check. The admins get the `review-held` notice.
- **The buyer is told**: event `reviews.review-disputed-for-author.v1` becomes the notice
  `customer.review-held-disputed`; the decision comes as `restored`, `hidden` or `removed`.
- **The moderator** shows it again (`publish`: the dispute is closed as dismissed, the first publication time
  stays, the shop hears `review-restored`), hides or removes it for a reason of the policy (the shop hears
  `review-hidden`). "Dismiss reports"
  is not offered, because it would leave the review hidden with nobody to check it.
- The report answers `{ reported, hidden }`. Log, audit and events carry ids and codes, never the text.
- Migration `20261225191600_reviews_disputed_illness_check`. Release: the migration, then every API node
  **and the worker** (an old worker drops the new event, so the buyer would not be told), then the panels and the
  site. An API rolled back after disputes exist refuses to publish, hide or delete those reviews (the CHECK): as the
  migrator, set `check_due_at` to NULL on them. The Review policy text (`sellers.p4`) promises this: a published copy of the page is changed
  together with the switch.

## Reviews v2 phase 5, PR 1 (6 Dec 2026): the buyer's notices

- New event `reviews.review-update-for-author.v1` (`reviewId`, `productId`, `accountId`, `update`,
  `reason`), written in the unit of the change, so the author hears what happened to their own
  review: `held` (the checks held a new review, or an edit sent a visible one back), `published`
  (an admin released a held review), `hidden` / `removed` (with the moderator's hide or remove code
  as `reason`; `none` for every other update), `restored`, and `seller-replied` (the shop's first
  reply; an edit of the reply says nothing). Not written for a review published at once (the buyer
  sees that on the form) nor for a detached author ("Former customer"). It names no seller, so the
  buyer's event cannot tie a buyer to a shop's answer.
- Notifications turns it into a notice with a new audience, `customer` (column `account_id`,
  migration `20261206190000_notifications_customer_notices`): kinds `customer.review-published`,
  `-held`, `-hidden`, `-removed` (both with `reason`), `-restored`, `-replied`; ids and codes only;
  kept 90 days, at most 50 per buyer and kind. The buyer reads them on
  `GET /notifications/me/notices` (`?before=&show=`), `GET .../unread-count`, `POST .../read-all`
  and `POST .../:id/read` (storefront session, CSRF on the POSTs, never in an acting-as session).
- Storefront: the account menu has "Notifications" (live signed-in buyer only) with the unread count;
  `/account/notifications` words each notice, names the product from the buyer's own reviews and
  orders ("a product" otherwise), gives the plain-language reason of a take-down with the Review
  policy link, and marks the notices read once seen.
- Erasure: a deleted account's notices are not removed at once; nobody can read them and they leave
  with the 90-day retention (FE-20261206-notifications-customer-notices-forget-on-erasure).
- Phase 5 PR 2 adds the day-2 and day-7 review-request email with unsubscribe.

## Reviews v2 phase 5, PR 2 (6 Dec 2026): the "How was your order?" email

- New system read `reviews.view-seller-order-review-state` (facade `sellerOrderReviewState`):
  `open`, `reviewed` or `closed` for one buyer and delivered seller order. `reviewed` means a
  seller rating of that order, or a product review whose `last_seller_order_id` is that order and
  that the author did not delete. `closed` unless the stored status is `on` (not `internal`), and
  past the review window. Notifications sends the mail only for `open`; see
  docs/modules/notifications/review-requests.md.

## Reviews v2 phase 3, PR 1 (6 Dec 2026): a buyer reports a review

Design section 4.4 and settings proposal section 2.4 ("Buyer report").

- Route `POST reviews/products/:publicId/report` (use case `reviews.report-review-as-buyer`, rule
  own-resources, refused in acting-as), body `{ reasonCode }`, answer `{ reported: true }`, 200.
  Any signed-in buyer, once per review (the unique key (market, review, reporter) makes a repeat the
  same answer), on a PUBLISHED review only. Never on their own review (`reviews.own-review`) or by a
  member of the review's seller (`reviews.own-store`): a store reports in its panel. At most 20
  reports an account in 24 hours (`BUYER_REPORTS_PER_DAY`; over it the report rolls back,
  `reviews.rate-limited`; FE-20261206-reviews-buyer-report-daily-cap-setting).
- Reasons (`domain/buyer-report.ts`): `personal-information`, `abusive`, `irrelevant`, `fake`. The
  admin queue's reason filter takes the store's and the buyer's lists together (`REPORT_REASONS`).
- Live settings: `reviews-buyer-report` (on), `reviews-buyer-report-threshold` (1 to 10, default 2)
  and one switch per reason. Off answers `reviews.disabled`; a reason that is off is
  `validation.failed` on `reasonCode`. The product summary carries `reportReasons` (empty while off or
  read-only), so the page draws the Report button only when a report can be made.
- Waiting reports: a buyer's report is stored `waiting` (new status, migration
  `20261206210000_reviews_buyer_reports`) until the Market's number of buyers has reported the
  review; the report that reaches it opens every waiting report together and writes one
  `review-reported` event (the existing admin notice). A review already in the Reported tab takes a
  new report as `open` with no second notice. The write locks the review row first, so racing
  reports cross the number once. A store's report opens at once, as before. The review is never
  hidden by reports. Dismissing or acting on reports closes the waiting ones too.
- Web: a "Report" text button after Helpful, for a signed-in buyer only; it opens a small form with
  the offered reasons and a note that the review stays up while the team looks. The answer is the
  same whether or not the review reached the queue. The list does not know the caller's own reports,
  so the button comes back after a reload (FE-20261206-reviews-buyer-report-own-state).
- Admin: Settings › Buyer reviews › Moderation tab gets a "Buyer reports" section; the queue and the
  customer page label the new reason "Fake review" and show a waiting report's status as is.

## Reviews v2 phase 3, PR 2 (6 Dec 2026): grocery quick tags

Design section 4.1 (owner decision 5 Dec 2026: tags are public) and settings proposal ("Quick tags").

- Tags (`domain/quick-tags.ts`): `fresh`, `well-packed`, `arrived-cold`, `good-value`,
  `would-buy-again`, `short-dated`, `damaged`, `not-fresh`. A closed, code-owned list: never free
  text, so tags need no moderation and never hold a review. Their words come from the storefront
  message catalogues (`reviews.tag.*`), so the language module translates them.
- Live settings: `reviews-quick-tags` (on), `reviews-quick-tags-max` (1 to 8, default 3) and
  `reviews-quick-tag-<tag>` per tag (on). Admin: General tab, section "Quick tags".
- Write: submit and edit take `tags` (offered codes, each once, at most the Market's number; kept in
  the list's order). Problems are `validation.failed` on `tags`: `type`, `not-allowed` (switched off),
  `unknown`, `duplicate`, `too-many`. An edit without `tags` keeps them; a tags-only edit is allowed.
  Deleting a review clears its tags.
- Storage: `product_reviews.tags TEXT[]` (CHECK: at most 8, no null, code pattern; the app role may
  update it) and `reviews.tag_counts` (market, product, tag, count), rebuilt with the product's
  rating summary (the same unit as each write and the nightly rebuild); a product's rows are deleted
  and written again only when they changed. Migration `20261206220000_reviews_quick_tags`.
- Read: reviews show only tags the Market still offers (a tag switched off disappears everywhere and
  comes back when switched on). The product summary carries `tagCounts` (offered order, counts above
  zero) and `quickTags`; both are empty while quick tags are off. The public list takes `tag` (an
  offered tag, else `validation.failed`) and combines with `stars`. `to-review` carries
  `quickTags: { offered, max }` for the form.
- Web: the review form shows the tags as toggle chips (checkboxes) and disables the rest at the
  Market's number; it sends `tags` only when tags are offered, so an edit never clears stored tags.
  The product page shows a "What buyers say" row of tag buttons with counts that filter the list
  (through `/api/product-reviews/:id?tag=`, checked against the site's list), and each review and
  the buyer's own review list their tags.
- Later: FE-20261206-reviews-quick-tags-admin-defined, FE-20261206-reviews-quick-tags-on-cards.


## Reviews v2 phase 5b, PR 2 (6 Dec 2026): "helpful" notice and "Be the first to review"

- New system read `reviews.list-recently-helpful` (facade `recentlyHelpfulReviews`): published
  reviews with an author that got a helpful vote since an instant, with the author and the helpful
  count, paged by review id (at most `MAX_RECENTLY_HELPFUL_PAGE` = 500). Empty unless the stored
  status is `on`. Notifications turns it into the weekly in-account notice "Your review of
  {product} was marked helpful N times", sent only when N grew; see
  docs/modules/notifications/review-helpful-notices.md.
- Storefront product page: while a product has no published review, a live signed-in buyer whose
  `GET reviews/me/to-review` lists that product (bought, delivered, window open, not reviewed) sees
  "You bought this. Write the first review", linking to `/account/reviews?order=&product=` (the
  form opened on that order; it posts nothing). Every such buyer is asked alike; nobody else sees
  it. `loadProductReviews` therefore answers a count of zero (not null) for a product with no review
  (the API marks that summary `shown: false`; off and `internal` are still `reviews.disabled`); the product page then draws only that invite, in its own "Customer reviews" section,
  and nothing at all for anyone else. `/account/notifications` words the new
  `customer.review-helpful` notice with its count.

## Reviews v2 phase 5b, PR 1 (6 Dec 2026): asking every buyer in the site

Owner decision 6 Dec 2026: build the in-site nudges; no reward of any kind for now (FE
reviews-money-incentive). ACCC rules held: every buyer with a delivered order waiting is asked the
same way, nothing is filtered by stars or by a guess of the buyer's mood, and an unhappy buyer is
never sent to support instead of the form. All of it reads `GET reviews/me/to-review`, so it is
behind the reviews status switch (404 while off: nothing is shown).

- No new API read: the web groups the to-review list by seller order (`pendingOrdersOf`). Each
  product sits under its latest delivered purchase; a seller order with only the seller rating
  left still has a card.
- Account > Reviews has two tabs, "To review (N orders)" and "Your reviews". One form per seller
  order (`OrderReviewForm`): stars and quick tags for each product, "Add a few words" (optional),
  one "show me as Verified buyer" choice, the seller rating (optional; once it has stars every
  question must be answered) and one Submit. Only the products that got stars are sent, one request
  at a time (the daily cap counts them); a refused product stays open with its reason.
- Links: `/account/reviews?order=<sellerOrderId>&product=<productId>&stars=1..5` open that order's
  form with the stars filled in. The link is a pointer only: the page needs the buyer's own
  sign-in and never posts by itself. An order with nothing left says so.
- Order page: under a delivered part that still waits, "How was it?" with five star links per
  product (they only open the form) and "Review this order". Orders list: "Waiting for your review"
  on the order card; the top note counts orders now.
- Reminder banner (`ReviewReminder`, in the store shell): a signed-in buyer of a live storefront
  sees "N orders are waiting for your review" at most once per browser session (sessionStorage
  key `mondapac.review-reminder`, set when shown); it can be closed; never on the reviews page or
  checkout; nothing when storage is unavailable.
- The "How was your order?" mail (phase 5 PR 2) now links to `reviewsPage?order=<sellerOrderId>`.
  A star row in the mail is deferred (FE reviews-request-mail-stars: needs product names in the
  mail and the owner's approval of the text).

## Reviews v2 phase 6, PR 1 (6 Dec 2026): photos on reviews (API)

Design section 4.2 (owner decision 5 Dec 2026: photos in phase 6, after phase 3).

- Live settings: `reviews-photos` (on/off, default and safe value off) and `reviews-photos-max`
  (1 to 3, default 3). While off, no photo is taken, shown, counted or listed anywhere public; the
  rows and files stay and come back when switched on.
- Write: `POST reviews/products/:id/photos` (`{ data: <base64> }`, one photo per request, the
  author's own review in its edit window, not hidden or removed). The upload goes through the file
  intake: size (4 MiB), type sniffing, the malware scanner when configured (required in production,
  fails closed: `file.scan-unavailable` 503), then `platform/images` re-encodes it into two JPEG
  renditions (large 1280 px inside, thumb 320 px cover) with every metadata block stripped
  (location included). The upload itself is never stored. Keys are built by code
  (`review-photos/<market>/<photo id>/<size>`, CHECK in the table).
- A photo always holds the review: adding one moves a published review to `held` (author-edit log
  `photo-added`, signal `has-photo`, the held event and the author notice) until a moderator
  publishes it. The add counts towards the daily write limit.
- Read: own photos `GET reviews/me/photos/:photoId/:size`; the public
  `GET reviews/public-photos/:market/:photoId/:size` (only an active photo of a published review,
  photos on; random public id; `nosniff`, sandbox CSP, cached 5 minutes); moderators
  `GET reviews/admin/moderation/photos/:photoId/:size`. Views carry `photos: [{ id, width, height }]`.
- Product summary `photos: { uploads, reviewsWithPhotos, strip }` (strip: newest 12 photos of
  published reviews); the public list takes `photos=with`. `to-review` carries `photos.max`.
- Leaving: the author's `DELETE reviews/products/:id/photos/:photoId`, deleting the review, a
  moderator's `remove` of the review, account deletion (`detachAuthor`) and the moderator's
  `POST reviews/admin/moderation/:reviewId/photos/:photoId/remove` (reason code, step-up
  `reviews.review.moderate`, audit `reviews.review-photo.removed`) mark the row `deleting`; it is
  never served again. The job `reviews.sweep-photo-files` (every 15 minutes) deletes the files,
  then the rows. Hiding a review keeps its photos.
- Storage: `reviews.review_photos` (migration `20261207020000_reviews_photos`); the app role may
  update only `status` and `deleting_at`.
- Later: FE-20261206-reviews-photo-removed-author-notice, -photo-orphan-file-sweep,
  -photo-modern-formats, -photos-in-seller-panel.

## Reviews v2 phase 7, PR 1 (7 Dec 2026): the seller's Reviews page numbers and saved reply texts

Design section 4.5 (owner decision 5 Dec 2026: phase 7 after photos).

- Statistics: `GET reviews/seller/stats` (use case `reviews.view-seller-review-stats`, key
  `reviews.seller.view`, closed query, `no-store`). Counts and averages only, never a text or a buyer.
  `windows`: average rating (hundredths) and review count for 30 and 90 days of the shop's published
  reviews. `answers` (90 days): reviews, answered, share in basis points, mean seconds from publishing
  to the first published reply. `arrival` (90 days): the share of seller ratings that said "arrived in
  good order" and the reasons given. The arrival share and reasons are returned only from the Market's
  `sellerRatingMinCount` answers (AU 10); below it `shown` is false and the rest is empty, so a shop
  cannot read one buyer's "no" out of the numbers (owner decision 2 Nov 2026, delivery-problem notice).
  The repository returns facts (`listSellerStatsReviews`, at most 20,000 reviews of the window, and
  `groupSellerArrivalSince`); `domain/seller-stats.ts` does the arithmetic. No migration for it.
- Saved reply texts: table `reviews.reply_templates` (migration `20261207040000_reviews_reply_templates`):
  name 1 to 60 and text 1 to 2000 characters (CHECK), one shop's own rows. Routes under
  `reviews/seller/reply-templates` (GET list with `max`, POST 201, PATCH `:templateId`, DELETE), all
  behind `reviews.seller.reply`; writes are refused in an acting-as session and when the Market has the
  seller reply switched off. A text is checked like a reply when it is saved (contact details, links,
  markup, blocked words: a field problem `not-allowed`, never echoed) and again when it is sent as a
  reply. At most 20 a shop (`reviews.template-limit`, 409; a soft limit: parallel requests of one shop
  can overshoot by the number in flight). Another shop's text is `reviews.not-found`.
- Seller panel: the Reviews page has a strip of four tiles under the title, a "Saved replies" header
  button (only with the reply key) and, in the reply dialog, a "Use a saved reply" picker (puts the
  text in the box, after any text already typed). The page reads `?view=` (all, unanswered, answered,
  low), so the dashboard task "Reviews to answer" opens on Unanswered (FE-124 done). The strip is left
  out when the numbers cannot be read; the list still opens.
- Screenshots: `design/reviews-ratings/phase7-shots/seller-*`, harness `apps/seller/test/reviews-stats-shots`.
- Later: FE-20261207-reviews-reply-template-limit-setting, -reply-template-variables,
  -seller-stats-by-product, -seller-stats-arrival-minimum-setting.

- Arrival numbers are coarse (owner decision 7 Dec 2026, Hassan's finding): the "arrived in good order"
  share moves in steps of 5 points, the answer count and each reason count in steps of 5 (a reason that
  happened never shows under 5), so a daily difference never shows one buyer's answer. Closed calendar
  windows were the other option and were not chosen.

- Signal codes in words (30 Dec 2026): the panel had no text for `delivered-too-fast`, `burst-of-new-reviewers`,
  `same-address-as-seller` and `same-payment-fingerprint` and showed the code. A new signal code needs its text under
  `reviews-moderation.signal` in `apps/admin/messages/en.json`.
