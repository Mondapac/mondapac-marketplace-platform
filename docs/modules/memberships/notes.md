# memberships: seller plans and entitlements (membership M1, small, no payments)

Speed mode (CLAUDE.md): no G1/G2 or design document. Source: the membership plan design
(`membership-plan-fa.html`, section 9 row M1) and the seller assistant design v5 section 13 (owner
decision Q4 of 25 Nov 2026: the assistant only for higher seller plans, set in the admin panel,
pilot sellers by admin override). The owner said «ساخت» for the seller assistant on 7 Dec 2026;
this module is its build phase M, the prerequisite of assistant PR 1.

## What the code does

- The seller plans of M1 are a registry in code (`SELLER_PLANS`): Starter (the default), Pro,
  Business. The plan builder (next section) holds them as data; the registry is what its seed starts
  from and what today's admin page lists.
- `memberships.plan_entitlements`: what a plan gives per entitlement key in a Market (today only
  `assistant.seller`). No row: the plan has no such entitlement (off). The value is a JSON object
  checked in code (`parseAssistantSeller`): `enabled`, messages per month for the whole seller team,
  price-list files per month, rows per file (at most 2,000), the assistant features and the daily
  AI spend cap in micro US dollars (the AI gateway's unit).
- `memberships.seller_plans`: the plan an admin put a seller on, with a reason. No row: the default
  plan. M3 will also change it from billing.
- `memberships.overrides`: an admin gives one seller an entitlement value until an end date (1 hour
  to 366 days ahead), with a reason: the assistant's pilot sellers and assisted onboarding. An open
  override (not ended, end date ahead) wins over the plan. One open override per seller and key; an
  admin may end it early; a trigger keeps an ended override from changing; no row is ever deleted.
- The single answer "what is this seller entitled to" is `MEMBERSHIPS_FACADE`:
  `ownEntitlements(context)` for the seller's own session (`own-resources`, also before approval)
  and `sellerEntitlements(context, sellerId)` for the system actor. It is read on each call (no
  cache) and fails closed: any error is the default plan with no entitlement. A value that no longer
  parses, or `enabled: false`, is no entitlement. Callers never look at a plan code to decide.
- Admin routes `memberships/admin/...`: the plans, one seller's membership, the open overrides,
  and the changes. Keys: `memberships.plan.view` and `memberships.plan.manage`, both protected (senior admin
  only; the Viewer role does not get the view key). Every
  change but ending an override spends a fresh two-step code (step-up action
  `memberships.plan.change`), checks the version the admin saw and writes one audit row. Refused in
  an acting-as session.
- `catalog.photo-studio` (photo studio phase 2d; photo studio design section 15, owner decisions
  Q10 and Q11 of 9 Dec 2026): the seller's background removal. Value `cutoutMode`
  (`automatic` every new photo, `manual` only the photos the seller asks for, `off`),
  `cutoutsPerMonth` (0 to 100,000 photos a calendar month of the Market; a photo counts once) and
  `whenLimitReached` (today only `no-cutout`: the photo stays on the white frame). Unlike
  `assistant.seller`, a plan with no row gives its code default (`PHOTO_STUDIO_PLAN_DEFAULTS`:
  Starter manual 30, Pro automatic 300, Business automatic 1,500); the plans view marks it
  `isDefault`, and the first admin change writes the row (version 1, audited with the default as
  `before`). Own audit actions `memberships.plan-photo-studio.changed` and
  `memberships.photo-studio-override.granted` (the assistant's actions keep their exact shape).
  The facade answers `photoStudio` (override, else plan row, else plan default); it is null only
  when the store cannot be read (fail closed: no background removal). The Market's own cutout
  switch in catalog comes first; catalog counts the photos (`catalog.photo_studio_seller_cutouts`).
- memberships imports sellers only (store names and whether a seller exists). It publishes no
  events yet: nothing consumes a plan change in M1.

## Plan builder (ADR-0063, membership design v5.2, build PR 0.1)

- Tables: `programs`, `plans`, `plan_versions` (one draft per plan; a published version never
  changes) and `plan_offers`. The live version of a plan is its published version with the highest
  number. The content types are in `domain/version-content.ts`.
- `memberships.seed-seller-plans` (worker start, then hourly; `SeedSellerPlans`, rule `system`) moves
  a Market's three seller plans: program `seller-plans` (on), version 1 of each plan with exactly what
  the plan gives at that moment. Later runs write nothing, except a version for a value that an older
  release wrote into `plan_entitlements` after the live version. Audited as
  `memberships.seller-plans.seeded` and `memberships.plan-version.caught-up`. Nobody has to run it.
- The facade answers from the live version of the seller's plan (`application/live-plans.ts`); while a
  Market is not seeded, from `plan_entitlements` as in M1. `planRef` names the true plan; `plan` stays
  the code of the three old plans (`starter` for any other). A retired plan still answers for the
  sellers on it. `seller-plans-move.spec.ts` checks that the move changes no answer.
- What a plan gives changes only by a publish (see Publishing). The route of M1 that set one value at
  once, `POST memberships/admin/plans/:plan/entitlements/:key`, went with PR 0.4: it had no notice and
  no second person.
- Library: `domain/library/conditions.ts` and `benefits.ts`. A piece names its fields; the admin form
  is drawn from them (`GET memberships/admin/library`) and `domain/draft-content.ts` checks a value
  with them. The two entitlements of M1 and the two order conditions are `available`; a `planned` piece may sit in a draft.
  A PR that makes a piece work sets it to `available`.
- Admin routes `memberships/admin/...`: `programs`, `programs/:programId`, `library` (key
  `memberships.plan.view`); `POST programs`, `POST programs/:programId/plans`, `PUT
plans/:planId/draft` (key `memberships.plan.draft`, protected, no two-step code: nothing reaches a
  member). A new program is off. A new plan gets the highest rank; the first plan of a program is its
  default. A draft is saved whole at the version the admin saw (0: no draft yet); a stale one is
  `memberships.conflict`.
- Rules for the next builds: publish only after `lockPlan`; a new path that publishes a seller plan
  also writes `plan_entitlements` until the old table is dropped; retiring a plan and changing its rank
  need their own column grants and audit actions.

## Who is on a plan (membership design v5.2 sections 5, 6 and 17, build PR 0.2)

- **Rules:** `domain/evaluation`, pure. A member has _ways in_ (`member_sources`: `orders`, `pass`,
  `points`, `admin`, `invite`); its plan is the highest-ranked one in force, else the program's default plan. The
  default is never stored as a way in; `members.source_kind` says `default`.
- **A level by conditions** lasts `lengthDays` whole days after the day it was reached, to the end of
  the last one in the program's zone. Then the days of that period are counted again with the live
  version's staying conditions (empty: its entry conditions): it goes on, or the plan those days reach
  takes over. A late job counts the same days. Within a period only a refund ends a level, never one
  for a fault of the seller or the delivery. A level keeps the version it was reached with to its end;
  an admin's grant always follows the live version (`plan_version_id` null).
- **Not known changes nothing.** A condition without data, a port that fails or a stored part that no
  longer parses is `unknown`: no new level, no end of one. An empty entry tree is no way in; an empty
  audience is everyone.
- **A program that is off** starts, ends and shows no level by conditions (they wait); what was bought
  or given stays in force to its end. Nobody new gets a row.
- **Writing** (`application/member-evaluation.ts`): read in one unit, ask for the purchases outside any
  unit, write in another. The write first moves `members.version`; of two evaluations at once one
  reads again. `EvaluateBuyer` is for one buyer after an order, a refund, a pass or a grant;
  `memberships.review-members` (hourly) looks at who is due and, once a day, at everyone in a program
  that is on. `member_changes` is append only (a trigger).
- **Reading** (`MEMBERSHIPS_FACADE`): `buyerLevel(context, accountId)` and `memberBenefits(context,
subject)` compute with the same rules at the moment of the call and write nothing. Only the member
  itself or the system actor gets an answer; anyone else and every failure is `unknown`, which is
  never `none`. Of the same benefit in two programs the better whole value applies
  (`best-benefit.ts`), never the sum; a `planned` piece is not given.
- **Conflicts** (`plan-conflicts.ts`) for the publish step (PR 0.4): it hands in the version of each
  plan that would be live. Blocking: free delivery that asks more on a higher plan, a value outside
  its bounds, a piece that does not work yet, no default plan. Only a warning: a plan with no
  condition and no offer, because Pro and Business are such plans today.
- **Sellers.** `seller_plans` still decides `ownEntitlements` and `sellerEntitlements`. The same unit
  that writes it writes the seller's `admin` way in, and `memberships.seed-seller-plans` copies older
  rows and what an older release wrote (`MoveSellerPlans`, audited as
  `memberships.seller-plans.moved`). `memberBenefits` of a seller may lag such a row by an hour.
- **Buyer club.** `memberships.seed-buyer-club` makes the program `buyer-club` once per hosted Market:
  **off**, with Bronze (default), Silver and Gold as drafts (`domain/buyer-club.ts`). The numbers are
  the owner's for Australia, the same number of units of its own currency in another Market. Once the
  program exists the seed never touches it.
- **Order conditions** (`orders.spend`, `orders.count`) are answered by the order counting (next
  section) through `CountedPurchaseFacts`. A counted delivery or refund evaluates its buyer in every
  program for buyers that is on, and the event is retried when that fails. The daily walk evaluates
  every buyer with an order in the last 92 days, so after a club opens everyone with orders is on a
  plan within a day; until then `buyerLevel` computes the same answer. `forgetBuyer` deletes the
  buyer's rows here too.

## Publishing (ADR-0063, membership design v5.2 section 13, build PR 0.4)

- Routes `memberships/admin/...`: `GET plans/:id/publish-check`, `POST plans/:id/publish`, `POST
plans/:id/schedule/cancel`, `GET plans/:id/versions` (newest 50), `GET versions/compare?a&b`, `POST
versions/:id/restore`, `POST plans/:id/estimate`, `POST programs/:id/status`. Reading needs
  `memberships.plan.view`; restore `memberships.plan.draft`; publish, cancel and status
  `memberships.plan.manage`. Publish (now or at a time) and status spend a fresh two-step code
  (`memberships.plan.change`) in the unit that writes; what is refused spends none. A restore only
  makes a draft and a cancel only takes back what has not started, so neither asks a code.
- **One path** (`application/publishing/go-live.ts`): a publish, a start, a return and a reverted
  review lock the program and the plan, check again and write the version, `plan_entitlements` of the
  three old seller plans and the audit entry in one unit.
- **Published is not live** (`domain/evaluation/publish-conflicts.ts`). While a program is off, a
  version may hold a planned piece. A program goes on only when its live versions hold none, no offer
  (nothing sells one yet), a default plan, and nothing the platform pays for buyers while the
  adviser topics `platform-discounts`, `platform-free-delivery` and `gifts-and-credit` are not all open. While it is on, every publish meets the same rules. The records a
  condition names (a customer group, an area) are not looked up: every such condition is still
  `planned`. The PR that makes one work must add the check.
- **Members** keep the version they hold to the end of its period; the default plan and sellers always
  have the live version. `applyNowToMembers` moves members of older versions to the new one at once
  (`applies_to_members`). It is refused when the new version is worse in anything than a version that
  a member still holds. A rejected review does not take the better version from them before their
  period ends.
- **Notice.** A change that is worse for members of a program that is on starts at least the days of the law and
  tax rule `plan-notice` ahead (ADR-0076, 14 to 365; it starts with 30), calendar days in the program's zone, when the plan is the default or has members. An unknown change
  counts as worse and as better. The schedule keeps the days it was decided with (`plan_schedules.notice_days`), so a
  later change of the rule never refuses its start; an unreadable rule answers `memberships.unavailable`. Nothing tells the members yet (FE-20261224-membership-change-notices).
- **Second person.** A publish in a program that is on, when it lowers a condition, raises a benefit
  or changes a price or a rate, opens a review in System requests (`memberships.plan-publish`), and so
  does turning a program on (`memberships.program-status`). Both take effect at once; a rejected review
  puts the version before back as a new version, or takes the schedule back. Turning a program off is
  immediate and not reviewed.
- **Schedule** (`plan_schedules`, one open per plan). The draft is frozen as a `scheduled` version; the
  plan can get a new draft meanwhile. `memberships.run-plan-schedules` runs every minute, takes each
  row under the plan's lock, and is safe to run twice or late. At the start it checks again:
  `superseded` when another version went live, `refused` when a rule fails; the frozen version then is
  the draft again, or `discarded` when there is a newer one. The return publishes the version before as
  a new one; a publish by hand while a return waits closes it (`return-skipped`). Local times are
  resolved once, in the program's zone, and kept as instants.
- **Estimate** (`domain/plan-estimate.ts`): only the numbers the admin assumes. It leaves out GST,
  payment fees, the income of passes and fees, and AI. It never blocks; a publish always needs a
  reason.
- Limits that must fall at once for everyone (the AI spend of a Market) are not in a version: they are
  the caps of Settings › AI, enforced by the AI gateway.

- **Deploy** the API and the admin panel of PR 0.4 together: the API no longer has `POST
plans/:plan/entitlements/:key`, which the older Settings page calls. Until both are out, a save on
  that page fails and changes nothing.

## Members and what an admin does to them (membership plan v5.2 section 14, build PR 1.2)

- **The list** (`GET memberships/admin/members`, key `memberships.member.view`) is a super list over
  `memberships.members`, buyers and sellers: tabs, search, filters, sorting, columns, saved filters
  (`admin.memberships.members`), choosing rows, export, pages by the Market's setting. A row is one
  member of one program (`<programId>:<memberId>`). A seller on the default plan has no row and is not
  listed.
- **Names are never copied here.** Buyers come from identity (`BuyerDirectory`, bound late by
  `MembershipsOrderEventsModule`) by the admin's own right to see customers, stores from sellers. A
  search asks them first; when one cannot answer the list is refused, never shown wrong. So the list
  cannot be sorted by name.
- **Spend and orders** are what the last evaluation read (`spend_minor`, `spend_orders`,
  `spend_days`, up to a day old), over the longest period a live plan asks about. They are null until
  the program is on. They are for the page only: no rule reads them.
- **Giving a plan** (`memberships.member.grant`, a fresh code, buyers only): until a day, at most 366
  days ahead, the day included, in the program's zone. It takes the place of what an admin gave before;
  a level by orders or a pass goes on beside it and the higher plan applies. One that would add
  nothing is refused. A seller's plan is changed on the seller's own route: its entitlements rest on
  `seller_plans`.
- **20 members a day per admin** (`GRANTS_PER_DAY`, the Market's day), one by one or in bulk, counted
  in `grant_days` by one conditional update, so requests at once cannot pass it. Over it nothing is
  given: the whole move becomes a System request of area `money`, high risk
  (`memberships.member-move`). Where the area is not reviewed it is refused
  (`memberships.grant-limit`), never done. The approval works the move out again and counts for nobody.
- **A bulk move** takes up to 100 buyers, all or none; who is paused or has as much is skipped and not
  counted. `member_moves` and its items let it be undone at once: its grants end as `undone`, one it
  replaced comes back until its own end, and who changed since is left alone. Undoing gives no part of
  the day back.
- **A pause** stops one program for one buyer: `members.paused_*` is set and the plan is empty, so
  every reader answers "no plan". Levels and grants run on. Pausing needs no code, resuming does.
- **The export** spends a code of `memberships.member.export` and is audited with the row count.
  When identity or sellers cannot give the names it is refused before the code is spent; when that
  happens halfway the download breaks off.
  Reasons are on the rows, never in the audit log.
- **The page** (Memberships › Members, `apps/admin/src/memberships/members`): a tile per level and way
  in filters the list; a bulk change shows its preview before it is sent, and Bulk changes lists the
  newest ones with their Undo. The Club card on the customer page (Overview) reads the same member.
  "Until" is the last day a plan holds, on the program's clock: the API answers the first instant
  after it. The file always adds the email, the pause and the member id to the columns shown.

## Plan builder admin pages (build PR 0.3)

- Memberships › Programs, Plans and Library (`apps/admin/src/memberships/builder`), read key
  `memberships.plan.view`; the edit controls show only with `memberships.plan.draft`. Publish, a
  schedule and its cancel, and the switch of a program show only with `memberships.plan.manage`
  (PR 0.4); publish and the switch ask the two-step code in place. Versions, compare and the estimate need no more than the page.
- Settings › Membership plans redirects to Memberships › Plans (PR 0.4): plan values are changed as a
  draft and published. The open overrides moved to the same page; giving one stays on the seller page.
- A plan's page has the tabs Details, Audience, Ways in, Benefits, Life cycle and Review and saves
  the whole draft at the version seen. A stale save keeps what was typed and offers Load the latest.
- Every condition and benefit is drawn from the library answer. A new piece needs no code here; a
  sentence under `memberships.builder.piece.<key>` in `en.json` only makes its summary read better.
  A field type the panel does not know is shown and kept as it was; a piece that left the library
  can only be removed.
- A `planned` piece cannot be picked in the Add menus. One that is in a draft already keeps its
  numbers editable, with the badge Not available yet, so the buyer club can be tuned before launch.
- A program's page shows its levels side by side and what is sold for them. Its drawers edit the
  same drafts through the same hook (`use-plan-draft.ts`) as the plan's page.
- Names for customer groups, areas and business activities come from the modules that own them, with
  their own keys; without the key the ids show and cannot be changed.
- Library reads every program to say where a piece is used (at most 50, a handful in practice).

## Plans on the pages of the store (build PR 1.4)

- The facade gives storefront three reads (`application/page-programs-flow.ts`): `publicProgram`
  (anyone; the program is on, live versions only), `previewProgram` (drafts and programs that are off,
  only for an admin session that holds `memberships.plan.view` now; anyone else gets the public
  answer) and `programChoices` (admins; names only). An admin who edits pages without
  `memberships.plan.view` therefore sees the names of programs that are off and of draft plans, on
  purpose: a page is prepared before its program opens. No price, value or date is in it. None
  of the three carries a member count. Off, retired, another Market or a fault: null.
- `domain/public-plans.ts` decides what is public. A plan is left out when it is by invitation only,
  when it has no name in the asked or the Market's language (ADR-0057), or when one of its audience,
  entry or stay conditions cannot be told: the library has it as `planned` or no longer reads its
  value, or it names records of another module by id (a customer group).
- A condition is answered as `{ key, value }` with its live numbers, in groups of `any` and `all`. The
  site writes the sentence (`plans.condition.*` in `apps/web/messages/en.json`, one per key), so it is
  translated with the rest of the site. **The PR that makes a condition `available` adds its sentence
  and its case in `apps/web/src/storefront/plan-source.ts`**; without them the plan module says it did
  not load, so a card never leaves a condition out.
- A benefit is public only when the library has it as `available`, by the fields of its piece. The
  daily AI spend cap of a seller is never answered. A new benefit with a field of our own must be
  narrowed in `publicBenefit`, as the two of today are.
- A plan without an offer is not the same as a free plan: the buyer site never writes "Free" from an
  empty `offers` alone. The program `seller-plans` is on since its seed, so `/sell/plans` is live as
  soon as the page is published.
- A new public benefit needs its words in the buyer site too (`apps/web/src/storefront/plan-source.ts`
  and `src/plans/plan-facts.ts`): a key it does not know is not shown. `commission.rate` is already
  worded; the seller calculator appears when every plan's public answer carries it.

## Order counting for the buyer club (membership plan v5.2 section 6, PR 1.1)

Counts from the first real order, whether or not the club is on. The condition evaluator reads it.

- **`memberships.club_counted_orders`**: one row per delivered seller order (unique per Market) with
  what the buyer paid for the goods (after every discount, tax included, no delivery fee), what was
  refunded of it and the part of the refund that is kept for the level. Rows are copied from the
  orders, never incremented. The fields of a delivery never change; the refunded amounts only grow.
- **Sources.** `ordering.seller-order-delivered.v1` (a collected pickup too) and
  `ordering.refund-succeeded.v1` only say "read this seller order again", so a repeated event or a
  refund before its delivery is harmless and there is no inbox. `memberships.reconcile-club-orders`
  (hourly, at worker start too, one Market per run) starts a walk over the deliveries of the last 92
  days once a day and goes on with an unfinished one from its page (`club_counting_sweeps`); the
  first walk is the backfill. It logs counts, and the ids of rows that say something the orders
  cannot (`memberships.order-counting.mismatch`), which it leaves alone.
- **Never counted:** delivery fees, cancelled or undelivered orders, and anything that is not an
  order (passes). There is no test order in ordering; if one is ever added, its facts must refuse it.
- **An order counts once**, at the delivery that brings its delivered parts to the plan's minimum
  together (`purchaseTotals`). Days are calendar days of the program's zone, today included
  (`countingWindow`). A$30, 90 days and the zone are arguments from the plan's data, not constants.
- **Two totals** (`PurchaseTotals`): `earned` takes every refund out (to reach a level, or to keep it
  for the next period); `holding` leaves in refunds for a fault of the seller or the delivery, so
  they never take a level away. Fault: not received, damaged, wrong item, not as described, cancelled
  by the seller, or lost by the carrier, asked at or after the delivery. Every other reason lowers
  both, a platform error with reason `other` too (the plan names only the seller and the delivery).
- **Read by the evaluator:** `readPurchaseTotals(deps, market, accountId, window, minimumOrder)` in
  `application/counting/counting-flow.ts`.
- **Wiring.** memberships never imports ordering (ordering imports promotions, which will ask
  memberships). `MembershipsOrderEventsModule` binds the ports to ordering's
  `deliveredSellerOrderFacts` and `deliveredPaidGoods` and to identity's `customerAccountExists`;
  until then every answer is "unavailable" and events are retried.
- **Erasure.** The customers deletion job calls `MembershipsPrivacyFacade.forgetBuyer`, which deletes
  the buyer's rows. An event or a walk that runs meanwhile looks at the account before and after its
  write, so it cannot bring them back.

## The buyer's own club card (membership plan v5.2 section 9, build PR 1.3)

`GET memberships/me/club` (use case `memberships.view-own-club`, rule `own-resources`) answers the
signed-in buyer's own card. The account comes only from the session: the route takes no id.

- 200 `{ state: 'known', club }`: the level, its last day, what is missing for the next level and to
  keep this one, the benefits, and the higher level the buyer was on in the last 30 days.
- 200 `{ state: 'unknown', club: null }`: a club is on but the level could not be worked out. It is
  never a level, and never Bronze.
- 404 `memberships.club-closed`: no club is on for this buyer, or it is paused for them. All look
  the same.
- 503 `memberships.unavailable`: not even that could be read.

The card and its progress come from one read of the member, so its parts always agree. Only spend and
orders are answered with numbers; any other condition is `other`, with nothing of what it asks. A next
level that is by invitation is left out. Amounts are minor-unit strings.

On the buyer site (`apps/web/src/account/club`):

- `useClub()` reads the card once a minute at most for the menu, the account home and the page.
- `ClubCard` draws a `Club` and needs no account page around it, so the plan pages can use it.
- The menu entry, the shortcut, the badge in the account panel and the card on the account home are
  there only for `ok` and `unknown`. A failed read shows nothing on the home.
- `/account/club` answers a real HTTP 404 while the club is off. The route is outside
  `app/account/(member)`: that layout draws nothing on the server before the session is read, so a
  `notFound()` below it answers 200.
- The words name no level in code: the name, colour and numbers come from the plan's live version. A
  condition or benefit without words is left out. There is no countdown and no invented number.

## Months of a level taken with points (marketing plan section 10, rule R18, PR 6.3 C)

`MEMBERSHIPS_REWARDS_FACADE` gives loyalty two calls (`application/plan-months.ts`):
`ownPlanMonthsOffered` (the buyer's own session) and `givePlanMonths` (the system actor).

- **A way in of its own**, kind `points`, beside the others. What the buyer earned by orders goes on
  underneath: it is reviewed and renewed as always, the higher level applies, and when the months end the
  earned one is what is left. The months hold the version that was live when they were given.
- **Points are never lost for nothing.** Months are offered only while the program is on, the plan is
  published, not retired, not the default, and for this buyer, and only to a buyer whose level now is
  lower. Who has this level or a higher one, by any way in and also when it ends in a day, is not offered
  it and is refused for good, so the points go back. The same for a paused buyer. A buyer who earns the
  level later, during the months, keeps both; the months are not made longer and no points come back.
  The same for Silver months under Gold months taken after them.
- **Everything else of the level is full.** Purchases earn points at the rate of the level in force, so
  also at Gold's rate during such months: count that in the price of the reward.
- **One redemption, one way in.** `member_sources.redemption_id` is unique per Market and is looked up
  before every check, so a repeat, also days later, answers the same way in whatever closed since. The
  member's version orders two redemptions at once: one gives, the other is refused.
- **Not known is never a refusal.** A call writes nothing 20 seconds after its start and
  answers `retry: true`, so a stalled try does not give what a later one refused. Purchases, the account or the store that cannot be read answer
  `retry: true`; loyalty asks again.
- **How long.** Whole calendar months in the program's zone, counted from the request, to the end of the
  last day (asked on 31 January: to the end of 28 February). They start when they are given. More than 48
  hours after the request they would be too short for the points, so they are refused for good.
- **Free deliveries (R18).** The way in keeps its own number a month (`free_deliveries_per_month`; null:
  the plan's). **Nothing reads it yet**, because `delivery.free` is still `planned`: the PR that makes it
  work reads this number first (FE-20261225-points-plan-free-deliveries); a test in `plan-months.spec.ts`
  fails as soon as the benefit becomes available, as a reminder.
- **Tax.** Refused while the adviser topics `platform-discounts`, `platform-free-delivery` and `gifts-and-credit` are not all open,
  after the look-up of the key.
- **Erasure.** The account is checked before the write and again after it; the months of an
  account erased in between are removed. Not yet when the process ends between the write and that second
  look (FE-20261225-points-months-erased-account).
- **An admin** sees them as "Taken with points" on the Members list and the Club card, and pauses the
  buyer to stop them. Giving a plan does not end them. No way in of this kind is ever made by hand.
- **Deploy:** the migration, then API and worker, then the admin panel, before `loyalty.enabled`. An older
  node reads the kind as any other way in that was given. `down.sql` keeps the months as a pass and loses
  the redemption: let the redemptions that were sent finish, then stop the points program first.

## Levels of many buyers for the admin Customers list (24 Dec 2026)

- `MembershipsFacade.adminBuyerPlans` (at most 500 accounts) and `adminBuyersOnPlan` (who is on one
  level, up to the caller's limit, with `more`) answer an admin with `memberships.member.view`. They
  read the same rows as the Members list, for buyer programs only, also while a program is off: the
  caller shows the program's status beside the level.
- `adminBuyerCounts` (at most 20,000 accounts, the same key; marketing PR 6.9) answers how many of them are on
  each plan of the programs that are **on**, in rank order, and never who. The points card of Analytics asks it.

## Deferred

- FE-20261225-points-plan-free-deliveries: use the number of free deliveries of months taken with points.
- FE-20261225-club-card-points-months: words for months with points on the buyer's club card.
- FE-20261225-points-months-erased-account: remove months whose account was erased during the giving.
- FE-20261225-points-reward-default-plan: refuse a points reward on the default plan.
- FE-20261224-memberships-program-copy-and-templates: a program from a copy or a template.
- FE-20261224-memberships-plan-rank-and-retire: rank, default and retire.
- FE-20261224-memberships-pass-refund-window: a refund window for a pass.
- FE-20261207-membership-plans-editable-in-admin: plans created and renamed in the admin panel (being
  built: design v5.2, phase 0).
- FE-20261224-memberships-drop-m1-plan-tables: drop `plan_entitlements` and `seller_plans` and stop
  writing them.
- FE-20261224-membership-conditions-without-data: the conditions that have no data yet.
- FE-20261224-membership-evaluate-buyer-account-check: refuse an erased account in `EvaluateBuyer`
  before a pass or a grant calls it.
- FE-20261224-membership-members-due-index: an index for the hourly review when the table grows.
- FE-20261224-membership-change-notices: tell members the days of the rule before a change that is worse for them.
- FE-20261224-membership-schedule-alerts: tell admins when a scheduled publish did not start.
- FE-20261207-membership-override-ending-reminder: a reminder before an override ends.
- FE-20261224-club-counted-orders-retention: delete counted orders older than the longest period.
- FE-20261224-club-platform-fault-refunds: decide whether a platform error keeps the level too.
- FE-20261224-club-counting-batch-account-check: one read for the accounts of a page, and a warning for
  orders without a recorded amount (today only a count in the job's log).
- FE-20261224-club-page-counted-orders: which orders were counted, on the club page.
- FE-20261224-club-page-savings: what the club saved the buyer this year.
- FE-20261224-club-page-pass-and-coupons: the pass and its coupons on the club page (phase 3).
- FE-20261224-club-card-free-deliveries-left: free deliveries left this month (phase 2).
- FE-20261224-club-card-home-space: the card moves the account home when it loads.
- FE-20261224-membership-pause-buyer-notice: tell a buyer that the club was paused or resumed.
- FE-20261224-membership-members-sort-by-name-and-level: sort the Members list by name and level.
- FE-20261224-membership-members-select-all-matching: move every member a filter matches, past 100.
- FE-20261224-membership-pass-refund-from-members: refund a pass from the member's row.
- FE-20261224-membership-delivery-paid-by-us: free deliveries on the Members list (phase 2).
