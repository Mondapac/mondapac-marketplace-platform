# promotions: package T1 (discount engine and domain, backend only)

Speed mode (CLAUDE.md): no G1/G2 or design document. The sources are the hand-off
`promotions-t1-engine.md` and sections 4, 6, 7, 8 and 14 of the Persian plan
`promotions-plan-fa.html` (both in the Project, outside the repo). The feature is switched off in
every Market until an admin turns it on. No checkout, budget reservation, ledger, commission,
refund or panel work is in this package.

## What the package holds

- `promotions` schema (migration `20261028103200_promotions_core`, with `down.sql` and grants):
  promotions with their targets and usage counters, co-funding opt-ins, the seller-promotion
  review queue, the first-order setting, per-zone free-shipping thresholds and the Market switch.
  Promotions, usage, opt-ins, reviews and settings are never deleted (a trigger refuses it for
  every role); only the target list and the zone thresholds may be deleted.
- A pure calculation (`domain/calculation`), tested first, with no Market lookup and no I/O.
- 25 use cases (admin, seller, a system quote for other modules, an anonymous was-price check).
- `PROMOTIONS_FACADE` with `quote` (rule `system`) and `wasPricesEligible` (rule `anonymous`).
  Neither is an HTTP route.
- Market config `promotions` (AU and the ZZ fixture): line discount cap, seller maximum, step-up
  amount, free-shipping default, new-seller days, prior-approval threshold and
  the first-order defaults. Its `wasPrice` is only the starting value of the law and tax rule `was-price` (ADR-0076),
  which the was-price check reads through `WAS_PRICE_RULES`; unreadable, no earlier price is eligible.

## The switch is runtime

No `promotions.enabled` in Market config. The state is the row of `promotions.market_settings`
(no row means `off`), moved by an admin with `promotions.settings.manage` (protected key, audited
`promotions.market-status.changed`, refused in acting-as, idempotent). While off, every write and
admin read answers `promotions.disabled` (404), and a quote is the cart with no discount and
`enabled: false` (checkout must never fail because promotions are off).

## Calculation rules

Four layers in order, each on what the one before left: item, seller cart, platform cart,
shipping. Wallet credit is payment, not a discount, and is not here.

- One item-level discount per line, the best for the buyer; on a tie the seller-funded one, then
  the smaller promotion id.
- One code per order. Only the entered code's promotion is a candidate; a wrong code is
  `NOT_APPLIED`, an unreadable one `UNKNOWN`.
- Automatic offers of different layers stack. A non-combinable promotion is used alone: the engine
  compares the stack of all combinable promotions with each non-combinable one alone and takes
  what is best for the buyer (ties: the stack, then the smaller id).
- The first-order discount does not stack with a platform code: the larger applies.
- All discounts together take at most `lineDiscountCapBps` of a line (AU 80%), never more than what
  is left of the line.
- The platform's share of the goods discounts of one order is capped at the order's commission,
  unless the promotion is a special campaign. Shipping discounts are platform-funded and outside
  that cap.
- Money is integer minor units. Every share is floored; the rounding remainder goes to the largest
  line, ties to the smaller line id. The result never depends on the input order.
- Free shipping applies per zone when the goods net of the order reaches that zone's threshold
  (the Market default until an admin sets one). In the per-seller mode (below) each seller's
  delivery is measured on its own.

## Who may do what

- A seller creates, edits, pauses and resumes its own seller-funded promotions on its own products.
  A seller promotion waits for an admin (`PENDING_APPROVAL` plus a review entry) when the seller has
  been active for fewer than `newSellerDays` (AU 30) or for an unknown time, or when a percent
  discount is above `priorApprovalDiscountBps` (AU 50%). Any other seller promotion is live at
  once and queues a post-publication check. Until an admin has approved a promotion, the
  calculation holds each line's seller-funded discount to the lower of the seller maximum and the
  approval threshold, which also covers fixed amounts (a fixed amount cannot be compared with a
  price when it is written).
- An admin creates platform and co-funded promotions, which need a budget. A fresh two-step code
  (`promotions.platform-funding.approve`, spent inside the use case's own unit) is needed when the
  platform's exposure of a budget is new or has grown past the Market step-up amount (AU 2000.00),
  and to mark a special campaign. The routes carry no `@RequiresStepUp` because the need depends on
  the data.
- Platform money of a type whose adviser topic is closed (`taxAllowsType` in `domain/promotion.ts`;
  docs/modules/tax/notes.md, "The tax adviser's answers") stays in test mode: it is refused outside test
  mode at write time and left out of a real order at quote time. So each type can be in test mode alone.
  "The tax ruling" in these notes means this topic; the old Market flag is gone since tax section PR 1.7.
- Every write is refused in an acting-as session.
- On the seller panel, Marketing > Exclusive perks (link, page and the discount and cashback cards)
  asks for `promotions.own-promotion.manage`, the one key the API asks for reading and changing the
  seller's own promotions; the commission card asks for `commission-payouts.earnings.view`. Until
  2026-12-24 the page asked for the platform's `promotions.promotion.*` keys, which no seller can
  hold, so no seller saw the two cards. `apps/seller/test/permission-keys.spec.ts` now fails when the
  seller panel names a key that is not a seller key of the API.
  Later (FE-20261224-seller-perks-intro-by-card): the page's intro speaks of the discount and the
  cashback also to a member who sees only the commission card.
- A Viewer reads usage counts only (`promotions.promotion.view`); budget, caps and spend need
  `promotions.promotion.manage`.

## Fail-closed adapters (no facade read exists yet)

- `SellerActivity` (since when a seller has been active): `sellers` publishes no such read, so
  the adapter answers "unknown", which the approval rule treats as a new seller. Until a later
  package replaces it, every seller promotion goes to the review queue.
- `PriceHistory` (days a product sold at a price) is built: `FacadePriceHistory` asks `catalog` when the
  unit was on sale (`onSaleSpans`: published, listed, its switch on), `inventory` when it was in stock
  (`inStockSpans`) and `sellers` when its seller could sell (`sellingSpansOf`: approved, the shop neither
  paused nor closed for days), then `pricing` for the time at the price inside all three. So a day on which buyers could not
  buy the unit is no day at its earlier price; part days add up. A unit never on sale in the window, a refusal
  or a fault of any of the four is "unknown", and the was-price check answers "not eligible". The time of a
  sale is taken off inside the same spans only.
  An Offer published again after a take-down keeps the days it was on sale before; an Offer moved to another
  product counts from the move. Days from before migration 20261225189700 on which a unit was switched off or
  out of stock for a while are not rebuilt and still count, for at most one window.
  A unit whose switch, Offer, stock or price changed more than 200 times in the window, or whose shop had
  more than 200 breaks in it, is "unknown" too, so one seller cannot make buyers' pages load without end.
  Not taken out: the hours of a normal day in which the shop is shut, on purpose (the price is still offered),
  and the time a seller without a valid tax registration could not be bought from (ADR-0073; the gate is off,
  FE-20261227-was-price-counts-buying-gate-days).

## Security review changes

- **Co-funded terms.** An admin edit of a co-funded campaign that changes the reward, the platform
  split, the products or the sellers withdraws every live seller opt-in (one audited
  `promotions.co-funding.changed` row each); the sellers opt in again. The seller's share of a
  co-funded discount (the part the platform does not fund) is held to `sellerMaxDiscountBps` of
  the line: at write time for a percent reward (`reward.bps:exceeds-seller-maximum`) and per line
  in the calculation (`sellerMaxShareBps`, also for a fixed reward). The calculation keeps one
  unit of that limit in reserve on a split campaign, because the platform share is spread over the
  lines with a rounding remainder and a line can receive one unit less than its exact share.
- **Platform share rounding.** The platform share of a promotion is `floor(total x split / 10000)`
  taken once and spread over its lines (remainder to the largest line, ties to the smaller id), so
  the sellers do not absorb every rounding unit.
- **Review versioning.** A seller edit moves the one open review of the promotion to the new
  reason and time. A decision names the promotion version it read (`promotionVersion`, the
  promotion's `updatedAt` from the queue item); a promotion changed since answers
  `promotions.invalid-state`.
- **Quote shape.** The currency and size checks of a quote run before the switch is read, so a
  mixed or foreign currency is `validation.failed` with the switch on or off.
- **Step-up.** (Free delivery: replaced on 2026-12-26, see "Free delivery settings".) A fresh code is
  also needed for a free-shipping threshold below the Market default
  and for switching the first-order discount back on with a monthly budget above the step-up
  amount. The threshold CHECK is now `>= 1`.
- **Per-seller maximum.** Market config `maxActivePromotionsPerSeller` (AU 50, ZZ 20) bounds the
  promotions a seller has active or pending (ended and paused ones do not count, but must fit
  under the maximum when they come back by resume or edit): `promotions.too-many-active` (409).
  The quote reads only the platform's promotions and those of the cart's sellers, each without a
  product target or aimed at one of the cart's products. The count is not locked, so a burst of
  parallel creates by one seller can pass the maximum by the number of racing requests.
- **Row locks.** Writes that decide on a promotion (edit, budget, pause, resume, review decision,
  opt-in) and the first-order settings read the row with a lock held to the end of the unit. The
  client sends no raw SQL, so the lock is a row update that changes nothing (`updated_at` set to
  itself, guarded by its current value).

## Phase 2 discount types

Six types on top of the core (migration `20261031090000_promotions_phase2_types`). Rules as built:

- **Tiered cart** (platform, cart layer): tiers are rows (`promotion_tiers`); the highest tier whose
  threshold the goods amount (after the earlier layers) reaches applies. Thresholds strictly increase,
  rewards increase, one kind per promotion, a FIXED amount stays below its threshold.
- **Buy X get Y** (seller): of every `buyQty + getQty` qualifying units the `getQty` cheapest get the
  reward (PERCENT or FIXED per unit); `maxRepeatsPerOrder` limits the groups. For the seller maximum
  and the approval threshold the headline share is `floor(getQty * bps / (buyQty + getQty))`.
- **Multi-buy** (seller): every `groupQty` units, cheapest first, cost the group price together
  (stored as a FIXED reward; API `groupPriceMinor`); never more than their own price.
- **Bundle** (seller): items `{productId, quantity}` (at least two); each complete set takes the FIXED
  amount off, spread over the lines by value. The items are also the promotion's product targets.
- **Flash sale** (seller or platform): `flash:{unitLimit, timeZone, startsLocal?, endsLocal?}`; local
  wall-clock times in the stated IANA zone become UTC (nonexistent or ambiguous DST times are refused),
  or plain `startsAt`/`endsAt` instants; mixing both is refused. An end is required. The unit limit is
  checked against the `FlashSales.soldUnits` port; unknown counts as 0 only in test mode, otherwise the
  flash sale is left out of the quote. The production adapter returns unknown until package T2 counts sales.
- **Batch codes** (platform, cart layer): an admin generates N codes (`POST .../batch-codes`, CSV, shown
  once); only the HMAC-SHA256 hash (keyed by PROMOTIONS_CODE_PEPPER) is stored (`promotion_batch_codes`, unique per Market). Length and alphabet
  come from Market config `promotions.batchCodes` (absent means unavailable, fail closed; entropy at least
  60 bits). Step-up is needed for each generating call when the platform budget is above the Market
  threshold; the audit action records the count and batch id, never a code. One code per order still holds;
  a code with no use left quotes as `NOT_APPLIED`, an unknown one as `UNKNOWN`. How often a code may be
  used: "Codes used several times and codes for a group" below.
- Multi-unit offers are worked out over the whole pool of qualifying units and become per-line candidates;
  a line is then covered by one offer or none (best for the buyer). One item discount per line, the line
  cap, the caps and the GST test-mode rule are unchanged. A stored row without the terms its type needs
  (no tiers, fewer than two bundle items) is left out of the quote.

- **Qualifying units are paid at full price (owner decision 2026-10-28).** A line that another
  item-level offer wins does not count toward a buy X get Y, multi-buy or bundle: the pools are rebuilt
  without such lines and the per-line competition is run again until no pooled line is won by another
  offer. The batch-code hash is HMAC-SHA256 keyed by `PROMOTIONS_CODE_PEPPER` (without it no code is
  generated or matched); a public code and a generated code cannot share text (checked on both
  sides; the generated code wins a quote); a malformed stored row is skipped in a quote and logged.

Package T2 (below) marks a code used on redemption and counts flash units sold. Still open: checking a
flash limit lowered below the units already sold. There is no re-download of generated codes.

## Phase 3 discount types

Four types on top of phase 2 (migration `20261031140000_promotions_phase3_types`). The Market switch stays
off by default. Every amount and threshold is Market config (`promotions.customerGroup`,
`promotions.referral`, `promotions.cashback`; absent means the type is unavailable, fail closed) or
promotion data; nothing is hardcoded.

- **Customer-group discount** (platform, cart layer, admin only): a segment, either a returning customer
  whose last order was at least N whole days ago (N is the promotion's own or the Market default
  `customerGroup.defaultReturningDays`, filled in at create and edit) or a delivery zone (the promotion's
  zones; the cart's shipping charges carry the zone). Evaluated on the server: the quote takes
  `customerAccountId` (never the browser) and reads the last-order fact from the `CustomerOrderHistory`
  port only when a returning-customer promotion is live. Unknown (no customer, port says unknown, port
  throws, customer never ordered) is not eligible. The engine has an `audience` filter that fails closed.
  The admin preview takes a stated `customer` (`daysSinceLastOrder`, `followedSellerIds`) so a segment can
  be tried without any module; it reads nothing.
- **Store-follower offer** (seller, seller-funded, seller cart layer): applies to the followed seller's lines
  only; the follow comes from the `StoreFollows` port.
- **Refer a friend** (since marketing 3.3 published as versions, see "The buyer referral reward and its
  review"; platform, admin only, wallet credit, not a discount, never in the quote): terms are a
  FIXED reward for the referrer, `refereeRewardMinor` for the new customer, `maxUsesPerCustomer` as the cap of
  rewarded referrals per referrer, a platform budget. Market limits cap each reward, the per-referrer cap and
  the qualifying window. A customer's code (`GET /promotions/referral/me`) is HMAC-SHA256 of the account under
  `PROMOTIONS_CODE_PEPPER` (Market alphabet and length, at least 60 bits), derived on demand so it can be shown
  again; only its hash is stored (`referral_codes`). Rotating the pepper invalidates every code and hash (the
  same consequence as for batch codes). `POST /promotions/referral/apply` records a PENDING referral for a
  customer who has never ordered (asked of `CustomerOrderHistory`; unknown refuses). Own code, repeat referral,
  prior orders and unreadable history all answer `promotions.referral-not-eligible` (409); an unknown or
  malformed code answers `promotions.not-found`, so the answer does not reveal which codes exist.
  Marketing plan PR 3.2 (ADR-0065): the buyer's one source is read before the code and claimed from
  `marketing` before the referral is written; a buyer brought by a shop's invite is not eligible, and
  `promotions.unavailable` when the source cannot be asked. The source is read again before the reward: a
  referrer who is not the source is `REJECTED`, `OTHER_SOURCE`.
  After the referred customer's qualifying seller order is delivered (`ordering.seller-order-delivered.v1`,
  handler `promotions.qualify-referral-on-delivery`) the abuse check runs (`ReferralSignals`, see
  "The check of a friend referral"), then the per-referrer cap and the
  budget (a referral the budget cannot cover whole is rejected `BUDGET_EXHAUSTED`), then both credits are
  reserved in one unit and paid through the wallet facade.
- **Cashback to wallet** (platform, admin only): X percent of the goods the delivered seller order was paid
  with (floored), within the promotion's per-order cap (shared across the seller orders of one order), minimum
  spend, budget, `maxTotalUses` and `maxUsesPerCustomer`; the larger of several live cashbacks wins, never both.
  Handler `promotions.cashback-on-delivery`. Cashback is per seller order because the delivery event is.

Credits (`credit_issuances`): one real row (PENDING, GRANTED, FAILED) per (kind, source), unique, and a unique
idempotency key `promotions:<kind>:<source id>` that the wallet also honours; a RECORDED note has a slot of its
own (partial unique indexes, see the review fixes below). Order of work per delivery: read, order facts
(another module, outside any unit), reserve the credit PENDING in a unit with the promotion row locked, call
`wallet.grantCredit` (source `promo`, reason `promotion`) outside any unit, then settle GRANTED or FAILED and
record the event in the inbox in one `runOnce`. A crash repeats the delivery and carries on from the wallet call.
The same event twice, or a new event for the same order, makes one credit. A final wallet refusal (account not
active, cap exceeded) is FAILED and not retried; any other refusal retries the delivery. The module never
touches wallet tables. PENDING and GRANTED credits hold budget and count against limits; a FAILED one releases.

GST test mode: a test-mode promotion only records the intended credit (status RECORDED, no wallet call, no
budget held, no use counted, not part of the per-order cap). A RECORDED note is made only when no real promotion
applies to the order, and a test-mode referral is left PENDING (not counted toward the referrer cap), so a real
program can still reward the referee later. A real platform promotion whose adviser topic is closed earns
nothing (skipped, nothing recorded); creation already requires test mode there. A test order never earns real
credit.

Fail-closed ports (no module publishes these yet; their adapters answer
"unknown"): `CustomerOrderHistory` (last order, ever ordered), `StoreFollows`, `DeliveredOrderFacts` (customer,
goods paid, placed time, test flag of a delivered seller order). Consequences while they
stay unknown: no customer-group or follower discount is ever offered, no referral can be applied, and the
delivery handlers retry a delivery whose facts are unknown (dead-lettered with an alert after the last
attempt) when a live promotion needs them, so turning the switch on before the owning modules publish these
reads is loud, not silent. With the switch off, or no live promotion of the type, a delivery is recorded as
handled without reading anything.

### Figures of friend referrals (marketing 3.10)

`promotions.view-referral-figures` (`referralFigures` of the reporting facade) counts invites, first orders
and credits in a window, the invite coupons used in it, and what is held now. `open` is true only while
new invites are taken with real rewards. A failed store is `promotions.unavailable`, never zeros.

### The check of a friend referral (marketing 3.2, R16)

- The module that owns the data compares it, and only `same`, `different` or `unknown` comes out
  (or `unread`: the comparison did not happen).
  `ordering.compareOrderContact`: the address and phone of the referred customer's qualifying order against
  the referrer's newest 20 paid orders (opened in memory). The match is generous: spelling, a missing or added
  unit and a country code do not hide a match, since it only leads to a person.
  `payments.compareOrderCard`: Stripe's card fingerprint of the same order against the referrer's newest 10
  payments, read from Stripe at that moment (6 s for the whole check) and never stored. "Different" needs every
  one of them to be readable; one that Stripe does not answer makes the answer `unread`. Older orders are not looked at: a
  referrer could push a card out of view with ten paid orders, which costs more than the reward (accepted). Nothing is answered about whom or what matched.
- One card for both is `REJECTED`, `SAME_PAYMENT`. A shared address or phone may be a family, so it is `HELD`;
  so is anything unknown: a referrer who never ordered, a pickup or purged address, an erased account, Stripe out
  of reach, or a card behind Apple Pay or Google Pay (its fingerprint is not the card's: it can prove "same",
  never "different").
- `HELD` keeps the seller order, the instant and the reasons (`SAME_ADDRESS`, `SAME_PHONE`, `ADDRESS_UNKNOWN`,
  `PHONE_UNKNOWN`, `CARD_UNKNOWN`). It does not expire and no later order decides it: a person releases or
  refuses it (marketing 3.3, which checks the caps and the budget again: a hold reserves nothing). The referrer
  sees it as pending. A referral whose program is paused or whose order is under the minimum spend is not
  compared. In test mode it is compared, but never held or refused. One whose cap or budget is reached is never
  held; one card for both is still recorded as `SAME_PAYMENT` first.
- A comparison that fails is logged as `promotions.referral-comparison-failed` with a code, the Market and the
  correlation id only. Many of them at once mean a fault of ours, not of the buyers.
- **A deleted account (R22).** Somebody whose earlier account was erased may not apply a friend's code, is
  promised no first-order discount and gets none in a quote or a redemption (`CustomerAccounts.isNewPerson` on
  identity's `ownAccountReturned`). It is asked only when the Market gives a first-order discount. Not knowing is
  no reward. The buyer sees the words of any other refusal, never that there was an earlier account.
- **The friends of one referrer** are compared with each other too, because one person with several new accounts
  shares nothing with the referrer: the order against the paid orders of 10 of the referrer's other friends who came to
  an order, the paid ones first, then the held and waiting ones, then the rest, by the same two facade calls (3 at a time, no more after 8 s;
  `referral-comparison.ts`). Something shared holds the referral (`FRIENDS_SAME_ADDRESS`, `FRIENDS_SAME_PHONE`,
  `FRIENDS_SAME_CARD`), and so does a friend who was left out or a comparison that did not happen
  (`FRIENDS_NOT_COMPARED`): doubts a person may overrule, because it can be a family. Too little to tell between
  friends is no doubt. A friend paid earlier stays paid. Migration
  `20261225178130_promotions_referral_friends_compared`. Not noticed: a chain, where each friend invites the next, and a
  friend refused before an order was kept (FE-20261225-referral-chains-of-accounts); and two friends of a replayed
  delivery, more than a return period late, that are decided at the same moment.
- How a held referral is decided: "The buyer referral reward and its review" below.
- Migration `20261225173000_promotions_referral_hold`; its `down` puts held referrals back to PENDING.

Not built here: refund or clawback of cashback and referral credit when an order is returned or refunded (T3,
out of scope: nothing is reversed today), a sweep that retries credits left PENDING (the delivery retry and the
dead-letter alert cover them for now) and listing a customer's own credits (the wallet history shows them). The
panel came with marketing PR 3.3 and the buyer site with PR 3.4 ("Invite friends on the buyer site" below).

## Phase 3 review fixes (PR #601)

Changes after review, all in the `20261031140000_promotions_phase3_types` migration (not yet merged, edited in
place) and the promotions module.

- **Reserved credits are always finished.** A delivery first looks up the credits that already exist for its
  source (cashback: by seller order; referral: the referral that seller order qualified, and its two credits) and
  calls the wallet for every PENDING one, whatever the Market switch or the programs say now. Only a NEW
  reservation is gated on the switch and on a live program. A credit that is already FAILED is reported as
  `failed`, never `issued`.
- **Test mode never displaces real credit.** Cashback picks among REAL candidates first and makes a RECORDED note
  only when none applies; the per-order cap, `maxTotalUses`, `maxUsesPerCustomer` and the budget count PENDING
  and GRANTED credits only. Uniqueness is two pairs of partial unique indexes: one for real rows
  (`status <> 'RECORDED'`) and one for RECORDED rows, per (market, kind, source) and per (market, idempotency
  key). A note therefore never keeps the real credit from being made later.
- **Test-mode referral decides nothing.** In RECORD mode the intended credits are noted, the referral stays
  PENDING and is not counted toward the referrer cap (no `QUALIFIED`, no `CAP_REACHED`/`BUDGET_EXHAUSTED`
  rejection). Once the program is real, the referee's next delivered order rewards both people for real.
  The referral stays bound to the program it was applied under, so "a later real program" means that program
  leaving test mode, not a second program taking over.
- **Market limits are applied at issue time.** The referral rewards are clamped to `referral.maxRewardMinor`,
  the cashback percent to `cashback.maxBps` and its cap to `cashback.maxCapMinor`, whatever the promotion says.
  A Market whose config has since dropped `referral` or `cashback` issues nothing new.
- **Apply order.** `POST /promotions/referral/apply` checks the order history and the already-referred state
  before it looks the code up, so an ineligible customer cannot probe whether a code exists.
- **Wallet refusals.** `wallet.customer-not-found` and `wallet.not-found` are final (FAILED, budget released),
  with the other final codes.
- **Database guard.** `BEFORE UPDATE` triggers allow only `credit_issuances` PENDING to GRANTED or FAILED and
  `referrals` PENDING to QUALIFIED, REJECTED or EXPIRED, for every role (the owner too).
- **Indexes.** `referrals (market_id, promotion_id, status)` and `(market_id, qualifying_seller_order_id)`;
  `credit_issuances (market_id, promotion_id, created_at DESC, id DESC)` for the list; the status index carries
  `amount_minor` as a trailing key column (the design's INCLUDE) so the budget sum is an index-only scan.
- **Credit list.** `GET /promotions/admin/promotions/:id/credits` pages by keyset: `limit` and `cursor` in, `items`
  and `nextCursor` out (an opaque cursor over `created_at, id`). It reads while the Market switch is off.
- **`viewMyReferral`** counts a referral as pending only while `expires_at > now` (the injected clock).
- **The engine refuses** a CUSTOMER_GROUP or STORE_FOLLOWER promotion that has no audience (it would apply to
  everybody).
- **Change log (no `brief.md` exists for this module).** New dependency: the `wallet` module's public facade
  (`grantCredit`, source `promo`, reason `promotion`); new tables `promotions.referral_codes`,
  `promotions.referrals`, `promotions.credit_issuances` and `promotions.inbox`.

### Operating notes and carry-forward

- **Do NOT turn the switch on in any Market that has a cashback or referral program configured until refund
  reversal (T3) is merged.** Until then nothing claws a credit back when an order is returned or refunded.
- **Switch-on order:** wallet on, then the fact ports published (`CustomerOrderHistory`, `StoreFollows`,
  `DeliveredOrderFacts`), then promotions. Otherwise the delivery handlers retry and the
  deliveries dead-letter (alert after the last attempt).
- `GET /promotions/referral/me` creates the customer's code row on first ask (a write behind a GET), once the
  customer has a paid order.
- `wholeDaysBetween` counts elapsed UTC 24-hour blocks, not calendar days or the customer's local days.
- Cashback `maxUsesPerCustomer` counts seller orders (one credit per delivered seller order), not orders.
- For REFERRAL, `maxUsesPerCustomer` is the per-referrer cap of rewarded referrals, and it is per program.
- Ordering must pass the session's own `customerAccountId` to the quote; it is not wired yet, so the
  customer-group and store-follower discounts are not offered until it is.
- Inbox retention (how long `promotions.inbox` rows are kept) is still to be decided.
- T2 carry-forward: a per-account rate limit on `POST /promotions/referral/apply`. The repo's rate counters
  (`catalog.rate_counters`, sellers' counters) are module-owned tables; there is no platform-wide limiter that
  promotions may use without importing another module, so the route has none yet. The apply route answers
  uniformly for ineligible customers, which limits what a probe learns, but it is not a limiter.
- Follow-ups: running counters on the promotion row for cashback volume (today `countLive` and `reservedTotal`
  aggregate the credit rows under the promotion lock), and a per-account code version so one customer's code can
  be revoked without rotating the pepper.

### Seller campaigns and payout preview (PB2)

- Two seller reads: `GET /promotions/seller/campaigns` (open co-funded campaigns split into `joined` and
  `available`; never the platform budget or spend) and `GET /promotions/seller/payout-preview` (what the shopper
  pays and what the seller gets for one unit; optionally whether the was-price may show).
- A seller may leave a co-funded campaign **only before it starts** (owner decision, 12 Nov 2026); after
  `startsAt`, `PUT .../opt-in` with `optIn: false` answers `promotions.invalid-state`. Joining stays possible
  while the campaign runs.
- Commission rule in the preview: commission is taken on the price **after the seller-funded part of the
  discount**; the platform-funded part never lowers the seller share. The rate comes from commission-payouts'
  seller-only `ownCommissionOn` facade read (own rate, else the Market default); no readable rate means
  `promotions.unavailable`, never a guess.
- Tax in the preview (commission GST fix, PR 3, 24 Nov 2026): the line's own tax rate, read on the server and
  never from the request. With `offerId` and `variantId` of the seller's own sell unit, the rate is that Offer's
  published tax category under the strategy in force (catalog `offerTaxCategories`, then tax `categoryRates`), the
  rate checkout freezes on the line. Without an Offer it is the strategy's rate for a line in no category, and
  `taxRateEstimated` is true. An Offer without a published category (for example a product never published),
  an unknown category or a tax refusal is `promotions.unavailable`; before this change such an Offer got a
  preview on the provisional rate. Checkout refuses such a line too. The ownership check runs before any rate is read.
- Two seller amounts: `sellerGetsMinor` = commission base − commission (before delivery and GST), and
  `sellerReceivesMinor` = price − seller-funded part − commission, the number the ledger credits (it holds the GST
  the seller owes when prices include tax). A seller screen that says "You receive" uses `sellerReceivesMinor`.
- The preview is before delivery. `minSpend` is ignored for item-layer campaigns, as the engine does. A campaign in test mode
  is listed to sellers with `testMode: true`.
- The preview calculates as if the campaign had no budget, so a very large price cannot reveal what is left of the platform
  budget. For a test-mode campaign it may show platform money that a real order would not get until the tax ruling.
- `listOpenCampaigns` is capped at 200 rows (safety). `setOptIn` still accepts a paused campaign; the list hides it.
- The seller screens and what they added to these reads: "Seller campaigns page (marketing plan PR 0.7)" below.

## Admin list reads (panels package PB1)

- `GET /promotions/admin/promotions` (Viewer, usage counts only) and `/promotions/admin/promotions/costs` (manager) take
  `q` (name contains, or code starts with), `type` (comma-separated), `owner` (`PLATFORM` or `SELLER`), `funding`,
  `status` or `view` (not both), `sort` (`CREATED`, `STARTS`, `ENDS`, `NAME`, `USES`), `order`, `page` and `limit`
  (1 to 100, default 25). The answer is `{ items, total, page, limit, counts }`; every item has a `displayStatus`.
  Before this package the answer was `{ items }` and `status` was the stored status; `status=ACTIVE` now means live at
  this moment.
- Display status (`domain/display-status.ts`): the stored `PENDING_APPROVAL` and `REJECTED` show as they are. Otherwise a
  promotion whose end has passed is `ENDED` (live or paused), a paused one is `PAUSED`, and a live one is `SCHEDULED`
  before its start, `BUDGET_USED_UP` once its spend reaches its budget, and `ACTIVE` in between. Credit types
  (referral, cashback) keep their spend in the credits, so they are never `BUDGET_USED_UP`.
- `counts` holds `ALL` and every status plus `NEEDS_REVIEW` (promotions with an open review entry), for the same text,
  type, owner and funding filters but not the tab or status, so the tabs keep their numbers while one is open.
  The query is built in `prisma-promotion.repository.ts` and is checked against the stored rows by the database spec.
  No raw SQL: the budget compare reads the few promotions that have a budget with their spend and compares them in code.
- `GET /promotions/admin/promotions/:id/activity` (manager): create, edit, pause, resume and budget changes from the
  promotion's own audit rows, newest first, with who (named as identity allows) and each term's before and after (scalars
  and money only; a step-up proof is never shown). Keyset paging with `after` and `limit` (1 to 50, default 20).
- `GET /promotions/admin/promotions/:id/sellers` (manager): the opt-ins of a co-funded campaign, withdrawn ones kept.
  No seller names and no per-seller product count or cost share: sellers gives an admin no name through its facade, and
  the engine records spend per promotion, not per seller.
- `GET /promotions/admin/reviews/count` (manager): the number of open review entries.

## Open points

- The identity role seed gains one key: the Viewer (seed version 21 on top of blog's 20, with its append-only snapshot entry
  and pin) receives the unprotected `promotions.promotion.view`. No default role receives the manage
  keys yet; the Platform Administrator grants them in a custom role.
- Permission keys have three segments (`promotions.promotion.manage`, `promotions.promotion.view`,
  `promotions.own-promotion.manage`, `promotions.settings.view`, `promotions.settings.manage`).
- The first-order monthly budget is spent by package T2 (below).

## Package T2: redemption at checkout (part A, promotions side)

Migration `20261116120000_promotions_redemptions`. Ordering's checkout calls it in part B.

- **`promotions.redemptions`**: one row per order and promotion (unique `(market, order, promotion_key)`). The
  key is the promotion's id, `first-order` or `free-shipping:<zone>` (`kind` PROMOTION, FIRST_ORDER,
  FREE_SHIPPING). Amount with its seller and platform shares, the customer, the hash of a redeemed generated
  code, the units of a flash sale, and for first-order rows the budget month (`YYYY-MM` in the Market zone,
  Market config `timezone`). Status RESERVED, then CONFIRMED (paid) or RELEASED (`ORDER_CANCELLED`, or
  `ORDER_REFUNDED` per the owner's refund rule). Never deleted; a trigger allows only RESERVED to CONFIRMED,
  RESERVED to RELEASED and CONFIRMED to RELEASED, with every other column unchanged, for every role; a row is
  inserted RESERVED (trigger). Each redeemed order also has a **head row** (`kind` ORDER, key `order`, zero
  amounts). A cancellation writes that row RELEASED when the order has none, so a cancellation and a redemption
  of one order always meet on the same unique key: whichever comes second sees the first, in either order.
  Backstop unique indexes: one live first-order row per customer.
  Every cancelled order leaves one RELEASED head row, even without a discount (small, accepted growth); a
  reader of a customer's redemptions (the customer page) filters out `kind = 'ORDER'`. A repeat is compared
  with the stored rows per promotion (amount and shares); the per-line and per-shipping split is not stored
  here, it is ordering's.
- **`promotions.redemption_seller_shares`** (marketing PR 0.8, migration
  `20261225141050_promotions_redemption_seller_shares`): what each discount of the order took from each
  seller's part of it (amount, seller and platform share, goods or delivery). One row per discount and seller;
  an order holds one seller order per seller, so the two name it. Written in the redeeming unit, right after
  the redemptions, from the allocations the price engine already calculated (`sellerSharesOf`), so the rows of
  a discount add up to its redemption. When a part names no seller (a delivery charge of the whole order) the
  discount gets no rows at all and a warning `promotions.redemption-not-split`; the checkout goes on and the
  report says "not known". Insert-only for every role (trigger, grants SELECT and INSERT). It has no status of
  its own: whether the discount still stands is the redemption's. Orders redeemed before the table have no
  rows and are not filled in here. No index led by the promotion: promotions reads the rows by order only, and
  the per-discount figures are read from reporting's own table (part 2 of 0.8, `discountUsesOfOrders` below).
  Deploy: run the migration before the new API version; the API writes the table at every redeemed discount.
- **The use of a generated code**: a row of `promotion_code_uses` and one on the code's counter, see "Codes
  used several times and codes for a group". The app may now UPDATE the `promotion_usage` counters (the core
  CHECK keeps them at zero or above).
- **Facade `redeem`** (rule `system`, use case `promotions.redeem-discounts`): ordering stores the order with the
  discounts of a `quote`, then asks to redeem them, sending the quote request and `discountSummaryOf(quote)`.
  In one unit: the order's rows are looked up (a repeat with the same discounts answers `already-redeemed`,
  with other discounts `validation.failed`; a released order `promotions.redemption-released`); the usage rows of the promotions the order took are locked in id order (and
  the Market's switch row when it took the first-order discount); everything is read again under the locks and
  the same calculation runs (`loadCart` + `priceCart`, shared with the quote). Equal to what the order holds: the
  use of the code is taken under the code's lock, the rows are written RESERVED and the counters move. Not equal (a
  budget, a total or per-customer use limit, the flash units or the code was taken meanwhile): nothing is
  written and the answer is `promotions.quote-changed` with the fresh quote, so the buyer confirms the new total.
  A lock that cannot be taken in time is `conflict.retry`. Off since the order was priced: `quote-changed` with
  the bare cart. The first-order discount is once per customer: a live first-order row of the customer on any
  order (two checkouts at once, an unpaid earlier order) prices the order as not the first. The fresh quote of a
  `quote-changed` was made with the order's old commission: ordering quotes again before it stores anything.
- **Subscribers**: `ordering.order-paid.v1` confirms the order's rows (`promotions.confirm-redemptions`);
  the new `ordering.order-cancelled.v1` (defined here, emitted by ordering in part B) releases them and gives
  back what they took: counters, budget, first-order money (the month's sum leaves the row out), the code
  (`promotions.release-cancelled-redemptions`). Both whatever the switch says now; both idempotent through
  the inbox. Confirm and release take the rows one at a time in key order (no deadlock between a payment and a
  cancellation of one order); a release re-checks the status under the lock, so a row confirmed meanwhile is
  still released and a row released already is never given back twice.
- **Quote changes**: `maxUsesPerCustomer` is now enforced, counting the customer's rows that hold; a quote
  without a customer gets no promotion that has the limit (fail closed), and the admin preview ignores it.
  The first-order discount takes what is left of the month's budget. The flash-sale counter
  (`RedemptionFlashSales`) sums the units of the rows that hold, so flash sales now apply to real orders.
- Not here yet: ordering's side (part B: the code at checkout, the discounts stored per line, the event, tax,
  Stripe, the ledger and refunds on the net amounts), the refund release (owner's decision pending), and a sweep
  of reservations whose order never settles (the order is stored before the redemption, so every row has an
  order that ordering cancels or confirms; the sweep covers a crash between them).

## Customers phase 4a, PR 4a-2: the seller's exclusive-customer discount (2026-11-17)

- New segment `SELLER_EXCLUSIVE` of the `CUSTOMER_GROUP` type: a seller's own discount for the
  customers who joined through its invite link (customers 4a-1). Seller-funded, on the seller's
  own lines (layer `SELLER_CART`), held to the Market's seller maximum like any seller promotion,
  and reviewed after publish like the store-follower offer. No days, group or zones.
- A seller may make `CUSTOMER_GROUP` only with this segment (any other: `segment.kind`
  not-allowed); an admin may not use this segment.
- A new exclusive perk (this discount, or the cashback of 4c-1) without `startsAt` starts when it is
  made: the seller's form asks for no start (fixed 2026-12-26; until then every create was refused,
  `startsAt` required). An edit, any other promotion and an admin must name the start. The form bodies
  are in `apps/seller/src/customers/perk-bodies.ts`, which the API tests send through the rules.
- The quote asks `customers.exclusiveSellerOf` (port `ExclusiveCustomers`; at checkout the buyer's
  own read, see "Customer groups at checkout") once
  per quote, only when such a discount is live; unknown or failing answers fail closed (no
  discount). The admin preview takes `customer.exclusiveSellerId` and reads nothing.
- Migration `20261117060000_promotions_seller_exclusive_segment`: `promotions_type_funding_check`
  lets the seller pay a customer-group discount exactly for this segment; `promotions_phase3_check`
  accepts the segment with no days and no group. `down.sql` refuses while such rows exist.

## Customers phase 4c-1: the seller's cashback (2026-11-17)

- `CASHBACK` takes the segment `SELLER_EXCLUSIVE`: seller-funded, seller-owned, for its exclusive
  customers on its own seller orders. Market setting `promotions.cashback.sellerMinBps` (optional)
  is the least such a cashback may credit (`reward.bps` `below-market-minimum`).
- The order facts port now reads ordering's `deliveredSellerOrderFacts` (adapter
  `FacadeDeliveredOrderFacts`, system actor only; failures are unknown), so cashback runs for real.
  The facts carry the seller.
- New port `SellerCashbackLedger` (adapter on commission-payouts' `recordSellerCashback`): after
  the wallet grant of a seller-funded credit; `false` keeps the credit pending (retry).
- A real cashback waits for the payout release: `credit_issuances.grant_after` (migration
  `20261117120000_promotions_credit_grant_after`), port `PayoutAnchors` on commission-payouts,
  job `promotions.grant-due-credits` (use case of the same name, system). The guard trigger gains
  one move (PENDING to PENDING: end the wait, amount kept or lowered) and grants GRANTED only after
  the wait; the app role may update `amount_minor` and `grant_after`. A cashback PENDING with no
  wait for an hour is finished by the job as it is (its amount is final).
- A payout hold and a lost chargeback stop the cashback (Hassan M-2): the anchor also answers
  `onHold` (an active hold on the seller order or the whole seller) and `disputeLost` (dispute
  debits above what was reinstated). A held credit is put back for 6 hours, one whose facts cannot
  be read for an hour (`postpone`: the wait only grows, migration
  `20261117140000_promotions_credit_postpone`), so a credit the job cannot finish never keeps newer
  ones out of a run (Hassan L-4). A lost chargeback fails the credit `order-disputed`, and none is
  reserved for a seller order already lost; a currency that no longer matches fails it
  `currency-changed`.
- A refund claws back unused cashback (customers phase 4c-2): `promotions.claw-back-on-refund`
  (system) listens to `refund-succeeded.v1`. For a GRANTED cashback of that order it works out the
  share the refund takes (the cashback the remaining goods would still earn is kept), records it in
  `promotions_credit_clawbacks` (one row per credit and refund, and per credit and `seq`: two refunds
  racing on one credit cannot both take the same share), asks the wallet to take it back from that
  grant's unused lot (`wallet.claw-back-credit`, so spent credit is never taken), and for a
  seller-funded cashback returns what was taken to the seller's ledger
  (`refund-cashback-seller`). A row is settled DONE once, with what was actually taken. A credit
  still waiting is lowered by the job instead; one whose wait ended but is not yet granted makes the
  refund retry. A credit the grant job throws on is put back an hour (Hassan L-7).
- What a cashback keeps is pro rata to what it was earned on (Hassan H-2): `reserved_minor` (the
  amount reserved at delivery) and `goods_minor` (the goods it was earned on) are stored with the
  cashback and never change (no UPDATE grant, and the guard refuses it for any role; migration
  `20261117150003_promotions_credit_earned_basis`). The grant job and the clawback keep
  `ceil(reserved × goods kept / goods)` and never read the promotion's rate or the Market's limit
  again, so a seller who lowers its rate cannot cut or take back what was earned. A cashback with
  no basis (made before) is granted as reserved and never clawed back. The clawback counts only
  refunds that succeeded (`succeededRefundedGoods` from ordering, Hassan L-9); the grant job still
  counts pending ones too (conservative: a pending refund that later fails leaves the customer
  that part short, never the platform out of pocket).
- Known limits, accepted for now: credit held by an open checkout when the clawback runs is not
  taken later (Hassan L-10, small; the seller has paid it); a lasting seller-ledger failure after
  the wallet took the credit leaves the row PENDING and the event dead-lettered with an alert, for
  an operator to finish (L-11); a cashback PENDING with no wait that keeps failing stays at the
  front of the grant batch (L-13; availability only). The anchor's `disputeLost` reads the
  seller's dispute decisions and filters by seller order (L-12, fails closed). Migration
  `20261117150002_promotions_credit_clawbacks`: insert-only identity, PENDING to DONE only, no
  delete; `down.sql` refuses while rows exist.
- Migration `20261117100001_promotions_seller_cashback`: `promotions_type_funding_check` makes a
  cashback the seller's money exactly with the segment; `promotions_phase3_check` lets a cashback
  carry no segment or this one. `down.sql` refuses while such rows exist.
- The delivered seller order's facts come from ordering's facade, which promotions cannot import
  (ordering imports promotions for checkout): `DELIVERED_ORDER_FACTS` is a
  `BoundDeliveredOrderFacts` that `PromotionsOrderEventsModule` binds to ordering's facade at
  start-up; unbound or failing, it answers unknown and the handlers retry.
- The line "cashback X will be credited on date Y" (owner decision, 2026-11-17: credit after the
  payout release, plus a display-only line). `promotions.view-my-upcoming-cashback` (rule
  `own-resources`, `GET /promotions/cashback/upcoming?orderId=`, `no-store`) answers the signed-in
  customer's PENDING cashback, newest first (at most 20), optionally of one order: amount, currency
  and `creditOn` (the payout release; null once that has passed and it is on its way). It never
  touches a balance; promotions off answers an empty list. The storefront's order page shows one
  note per item under the summary. The storefront has no wallet page yet, so the wallet side of the
  line waits for one.

## Package T2: discounts at checkout (part B, ordering side)

Migration `20261117040000_ordering_discounts`: `order_lines` gains `discount_amount` with its seller and platform
shares (CHECK: shares at zero or above, they add up to the discount, the discount at most the line);
`seller_orders` gains `discount_amount` and `shipping_discount_amount` (within the goods and the delivery; the
total covers what is left); the cancel reason `discount-changed`. Existing rows read zero.

- **Checkout** (`start-checkout`, card `pay`): takes an optional `code` (trimmed, printable, at most 64; empty is
  none). Ordering quotes promotions under the customer's own `CallContext` (new own-session use cases
  `promotions.quote-own-discounts` and `promotions.redeem-own-discounts`, rule `own-resources`: a customer, not
  acting-as, only their own account, `testMode` always false; the facade picks the system or own use case by the
  actor). The quote carries each line's product (catalog), the delivery charges with the address's ServiceArea
  code as the zone, whether this is the customer's first paid order, and the order's commission; when the
  platform's share moves the commission, the quote is asked again (at most 3 times). A code that does not apply
  answers `ordering.discount-code-not-applied` (422) before anything is reserved.
- **Why a code gives nothing** (marketing PR 0.1, 2026-12-24): `quote` answers `codeRefusal` with one of a closed
  list, `CODE_REFUSAL_REASONS`. `not-usable` is the one answer for a code that does not exist, a group's code for
  somebody outside it, another person's code, any refused single-use code, and one that is paused, waiting for
  review, not started, in test mode or on platform money that is not allowed yet: it never says which. `ended`,
  `own-limit-reached`, `minimum-spend` (with what is still to add), `no-saving` and `delivery-not-chosen` (a coupon for a
  delivery, priced without a delivery charge) are given only for a public code or
  one the customer is entitled to. A new reason must keep that rule (`application/code-answer.ts`).
- **Discounts by name**: `quote` also answers `discounts`, the buyer's view of what was taken off (`code`,
  `first-order`, `offer` with its seller, `delivery`), without promotion ids or who funds them.
- **Tries of a code** are limited in one place for every screen that takes a code (`contracts/code-tries.ts`,
  `openCodeTry`): 10 per account and 30 per origin, a code that was no wrong guess is given back. The Rewards box
  must use it too. Codes are never logged.
- **Prices**: the discounts are stored per line and per seller order; tax is worked out on the line minus
  the seller's share of its discount (ADR-0073, addendum) and on the delivery minus its discount; the Stripe packages are the net goods, the net delivery
  and the added tax; the commission ledger gets each line minus its seller share; refunds are per unit of the
  net line (the shares floored cumulatively) and of the net delivery.
- **Why a delivery was discounted** (delivery cost report PR 1.1, migration
  `20261225041000_ordering_free_delivery_reason`): the quote answers a `reason` per delivery charge and checkout
  freezes it in `seller_orders.free_delivery_reason`. `threshold`: the goods reached the free delivery amount (the
  zone's or the seller's); `offer`: a promotion or a code; `both`: each of the two alone gives the delivery at least
  the discount it got (one promotion pays and a tie is settled by the id, so the payer alone would be chance). Null
  without a delivery discount and on older orders (nothing is backfilled; the report says "Not recorded"). It is a
  label for reports: it changes no amount, is not part of the redemption's comparison, and no API answers it yet.
  Free delivery of a membership adds its value to `FREE_DELIVERY_REASONS`, ordering's `FreeDeliveryReason` and the CHECK.
  A report names `offer` "offer or code", since it covers both.
- **Which promotion pays for a delivery** (2026-12-24, FE-20261224-free-delivery-capped-offer-tie): one per
  delivery, chosen so that the order's deliveries together cost the buyer the least AFTER every offer's cap,
  per-order limit and budget (`choosePayers` in the engine). Before, offers were compared before their limits, so an
  offer capped at 5.00 could take the place of free delivery on an 8.00 delivery and the buyer paid 3.00. A limit
  holds for the whole order, so the deliveries of several sellers are decided together. On a tie an offer whose
  limit binds in this order loses, so it keeps its budget; other ties go by funding, then id. The stored reason
  follows the promotion that pays.
- **Redeem** runs after the order is stored, up to 3 times on `conflict.retry`. Any other failure cancels the
  order with `discount-changed` (stock released, `OrderCancelled` emitted): a changed quote or a released order
  re-prices and answers `ordering.price-changed` with the new total; nothing is charged.
- **`ordering.order-cancelled.v1`** is emitted whenever an unpaid order is cancelled (expiry, payment
  failure, superseded, a failed checkout). promotions subscribes to ordering's events from `PromotionsOrderEventsModule`, a
  binding module: ordering imports promotions, so `PromotionsModule` holds no ordering import (no file cycle).
- **Safety sweep** `ordering.settle-stale-redemptions` (worker, every 15 minutes, rule `system`), two passes:
  (1) ordering's own orders still waiting for payment with no money moved, whose payment page expired over an
  hour ago, are cancelled as `expired` (never voiding a payment; an order with a payment held is
  left to its payment events; a linked card PaymentIntent that moved no money, such as an unfinished 3DS step,
  is cancelled at Stripe first, and one Stripe reports as holding or taking money leaves the order waiting:
  ADR-0055, BUG-045; a hosted order's Checkout session is read first: a paid one is applied through
  confirm-payment, only an expired one expires the order, ADR-0056, BUG-056); (2) promotions lists, in pages by order id (`promotions.list-stale-redemptions`,
  at most 100 a page, read only), the orders still holding RESERVED rows written before the longest payment
  window an admin can set (60 minutes) plus one hour; confirmed confirms them, cancelled or unknown releases them (`promotions.settle-redemptions`), and an
  order still waiting is passed over (paging by id, so it never blocks the rest) and logged as a warning. It
  lives in ordering because promotions cannot read ordering without a cycle.
- **Limits**: a checkout with a code is counted per account (10 per 10-minute window of the `checkout-payment`
  counter, applied or not), so the code answer is no guessing oracle. An order the discounts make free is
  refused (`ordering.check-unavailable`) before anything is reserved; a seller part at no cost sends no Stripe
  line.
- Follow-ups: orders at no cost (a 100% voucher) need an owner decision; the web checkout's code box still checks the sample codes, because the storefront's Pay is not
  wired to `POST /orders/pay` yet (the live checkout sends the code once it is); the refund release waits for the
  owner's decision.
- **Part C (panels)**: the admin and seller order pages and the admin order document show each line's discount
  and the seller order's goods and delivery discounts (rows only when above zero); the admin names the cancel
  reason `discount-changed`. The buyer's account orders read the same fields and total what the buyer paid.
- **A customer's usages** (customers management phase 2b, item e; 17 Nov 2026):
  `GET promotions/admin/customers/:customerAccountId/usages` (`promotions.list-customer-promotion-usages`,
  `promotions.promotion.view` and `customers.customers.view`, like every customer-page tab; admin only, refused in
  an acting-as session). One row per discount an order of the
  customer took (stored promotion with its name, first-order offer or zone free delivery; never an order's head
  row), newest reservation first then id, keyset pages of 1 to 100 (default 50) through
  `redemptions_customer_newest_idx`. A row carries the order, the discount (minor units and currency), whether a
  single-use code was used (the code is never kept), the status (RESERVED can still be released; only CONFIRMED
  counts as used), the release reason and the three instants; never the seller or platform share. Works while the
  Market switch is off. No migration. `usedAt` is the reservation instant (when checkout took the discount);
  `confirmedAt` and `releasedAt` say how it ended. There is no total: the tab pages with "Load more", like the
  other per-customer histories. It is a plain table, not a super list (rule 14): one customer's discounts rarely
  pass 50 rows; if the product wants a super list here, filters and a count are a follow-up.

## Discount cost for the dashboards (dashboards v2, phase 2)

`PROMOTIONS_REPORTING_FACADE` (contracts/promotions-reporting.facade.ts) is what reporting reads of
promotions for the dashboards. `promotions.sum-discount-cost`: the redemptions whose order's payment
was confirmed in a window (at most 400 days), in one currency and the caller's tenant, summed by
kind and status in one read-only unit: what still stands (CONFIRMED), per kind with its uses, the
orders counted by their head rows (kind ORDER, one per redeemed order), and what the window's orders
gave back since (RELEASED after confirmation). Totals only: no order, customer, code or promotion
leaves the module. Keys `commission-payouts.settlement.view` (the dashboard's money key) and
`promotions.promotion.manage`, both, never `promotions.promotion.view`, whose holders see usage
counts but no spend (owner decision of 28 October, confirmed for this card on 25 November); a
platform admin acting as themselves only. A store failure is `promotions.unavailable`, never a zero.

Index: `redemptions_confirmed_idx` on `(market_id, confirmed_at) WHERE confirmed_at IS NOT NULL`
(migration `20261125074000_promotions_redemptions_confirmed_index`, built CONCURRENTLY alone in its
file, dropped CONCURRENTLY in `down.sql`). RESERVED rows have no confirmation, so they stay out of it.
Tenant and currency are filters on the window's rows. Migration-only, like the other partial indexes
of the table (Prisma's schema does not describe it).

Release note: a CONCURRENTLY build that fails (a cancelled deploy, a lock timeout) leaves an INVALID
index behind and the migration marked failed. Recover with
`DROP INDEX CONCURRENTLY IF EXISTS "promotions"."redemptions_confirmed_idx";`, mark the migration
rolled back (`prisma migrate resolve --rolled-back 20261125074000_promotions_redemptions_confirmed_index`)
and deploy again.

Counting orders by head rows: every redeemed order has exactly one head row, and an order with no
discount writes none (redeem answers `nothing` first). A head row is still written when every
applied amount of the recalculated quote is 0 (those rows are skipped); that cannot happen today,
because the quote's summary leaves zero amounts out and a mismatch with the order's discounts stops
the write (`quote-changed`), but a change there would count such an order as discounted. A head
row born RELEASED by a cancellation before redemption has no confirmation, so it never counts.

Timing: `confirmed_at` is when promotions handled `ordering.order-paid.v1`, not the payment's own
instant. Near local midnight the outbox delay can move an order's discount to the next Market day
than its GMV; over a period the difference is negligible, and the card says it counts by
confirmation.

## What Analytics > Marketing reads (marketing plan PR 0.8, 2026-12-24)

Five more methods of `PROMOTIONS_REPORTING_FACADE` (`application/discount-use-flow.ts`), each one use
case and one read-only unit. None of them returns a customer or a code.

- `discountedOrders` (`promotions.discounted-orders`, rule `system`): the ids of the orders with
  discounts that were paid, or cancelled after it, in a window, by order id, at most 100 a page. It
  reads the head rows through `redemptions_confirmed_idx` and `redemptions_released_idx`
  (`(market_id, released_at) WHERE released_at IS NOT NULL AND confirmed_at IS NOT NULL`, migration
  `20261225141400_promotions_redemptions_released_index`, CONCURRENTLY, alone in its file; a failed
  build is recovered as described above for the confirmed index).
- `discountUsesOfOrders` (`promotions.discount-uses-of-orders`, rule `system`): every discount those
  orders took, with its payer shares, whether the order gave it back, and its part per seller.
  `sellers: null` means "not recorded" (redeemed before `redemption_seller_shares`), never "none".
- `runningDiscounts` (`promotions.list-running-discounts`, keys `commission-payouts.settlement.view`
  and `promotions.promotion.manage`, a platform admin acting as themselves): how many discounts a
  buyer can get now, and the first ones by the caller's ranking. Test-mode promotions and wallet
  credits are left out. The first-order discount and free delivery are "Market settings": keys
  `first-order` and `free-shipping`, no name, and there only once their topics (`platform-discounts`, `platform-free-delivery`) are open, as at
  checkout. The first-order budget is the current month's; free delivery has none, and all its zones
  are one row. With promotions off nothing runs.
- `reviewsToDecide` and `budgetsNearLimit` (key `promotions.promotion.manage`): two counts for the
  admin work queue. The first is the open review entries; the second the same promotions as the list's
  budget warning (80% or more, `budgetWarningIds`), plus the first-order discount against its month.
  Both are empty while promotions are off.

Two more since marketing plan PR 1.6 (`application/coupon-figures-flow.ts`), both with the keys
`commission-payouts.settlement.view` and `promotions.promotion.manage`, for a platform admin acting as
themselves:

- `codePromotions` (`promotions.list-code-promotions`): which of at most 5,000 promotion keys are used
  with a code, `public` (`CART_CODE`), `generated` (`BATCH_CODE`, personal coupons too) or, since marketing PR
  6.3 D, `points` (the one promotion behind the coupons made from points). A key that is not in the answer
  needs no code. `discountCost` tells the same split in `codes` and `points`, one beside the other.
- `couponFigures` (`promotions.view-coupon-figures`): `endedUnused`, the generated codes and personal
  coupons without one use whose own end or promotion's end, whichever came first, is in the window and
  has passed; cancelled and test-mode ones are not in it. `now`: those that can be used now, and those
  of them that end within 7 days in the Market's zone; null while promotions are off or the tax ruling
  is missing, as at checkout. `apologyUses`: order, promotion key and amount of the apology coupons in
  the paid orders; null without `promotions.promotion.view`. No code and no customer leaves the module.
  Coupons made from points are in neither `endedUnused` nor `now`: they are no part of the Coupons card.

Measured with 200,000 codes, half of them personal coupons: 0.2 s for each of the three counts (they
run one after the other in part and read all codes of the live promotions) and 0.05 s for the apologies. The section has 1.5 s, so stored
totals are needed before coupons grow past about 400,000 (FE-20261225-coupons-list-stored-totals).

## What Net revenue reads (Net revenue PR 1.2, 2026-12-24)

`PROMOTIONS_REPORTING_FACADE` gains three reads of the wallet credits promotions owe, rule `system`,
in read-only units: `cashbackOfOrders` (1 to 100 orders), `referralCredits` (1 to 100 credit ids) and
`referralCreditsGiven` (a window `[from, to)` of the instant given, by id after a cursor, at most 500
a page). `discountCost` with its admin keys is unchanged.

- A row is: credit id, order (cashback only), kind, funding, state, amount, clawed back, currency and
  the instant given. Never the customer, the promotion, the wallet journal or the failure reason.
- `pending` and `granted` are money; `failed` answers amount 0; a RECORDED test-mode note is never
  answered. The amount can fall once, when a waiting cashback is fixed at the payout release.
- `clawedBack` sums `clawed_minor` of the DONE clawbacks: what the wallet took, never the
  `amount_minor` that was asked for.
- `funding` SELLER is the seller's money: the reader must not count it as a cost of the platform.
- A referral reward answers no order, although its row names the qualifying one: it is a cost of its
  own day, not of the order.
- The instant given is `created_at`, taken before the commit: a window that ends now can miss a credit
  that is not committed yet. It never changes, so a credit keeps its Market day when it is
  granted, fixed or failed later.

`promotions.credit-changed.v1` goes to the new `promotions.outbox` in the unit of the change. Payload:
`changeId`, `creditId`, `orderId` (cashback only), `kind`, `change` (`reserved`, `amount-fixed`,
`granted`, `failed`, `clawed-back`). The aggregate is the change (a fresh id, version 1) because a
credit has no version column. Only a row that really changed publishes: not a replay, a RECORDED note,
a longer wait or a clawback that took nothing. Two changes of one credit can arrive in any order, so a
subscriber reads the credit again and never applies the event as a delta. Reporting subscribes
(`reporting.net-revenue-credit`, net revenue PR 2.2).

- Migration `20261225105000_promotions_wallet_outbox` (with the wallet's outbox).
- Deferred: an index for the window read of referral rewards
  (FE-20261224-referral-credits-window-index).

## Per-seller free delivery (summary seller link PR 4, 2026-12-10)

- The Market's free-delivery mode (`promotions.free_shipping_modes`, one row per Market):
  `WHOLE_CART` (the default, and what a Market with no row has: the zone threshold against the
  whole order's goods, every delivery free) or `PER_SELLER` (each seller's goods net of discounts
  against that seller's own number in `promotions.seller_free_shipping_thresholds`, or the mode's
  `seller_default_minor`; only that seller's delivery is free). In `PER_SELLER` the zone thresholds
  are not used. Amounts are minor units of the Market currency (no currency column, as for the
  zone thresholds).
- The quote still emits one free-shipping offer per zone (`free-shipping:<zone>`, so redemption
  keys and their CHECK are unchanged); `perSellerMinSpend` makes the engine compare each charge
  with its own seller's goods. A charge of the whole order (no seller) never gets it.
- How the settings are changed: next section.
- Buyers: `promotions.view-free-shipping-threshold` (facade `freeShippingTerms`) answers the
  whole-cart amount or each asked seller's amount, behind the same gates (promotions on, tax ruling
  confirmed). `POST /orders/summary` answers `sellerFreeDelivery` per delivering seller in this mode
  and `freeDelivery` null.

## Free delivery settings (2026-12-26)

- **One switch per Market** (`free_shipping_modes.enabled`, migration
  `20261225186820_promotions_free_delivery_switch`), off until an admin turns it on. Off, or no row,
  means no free delivery from the Market in any quote, test orders included. FREE_SHIPPING
  promotions and coupons and membership delivery do not depend on it.
- **The tax ruling still comes first**: while the adviser topic `platform-free-delivery` is closed no buyer gets a
  delivery the platform pays for, whatever the switch says (the first-order discount: `platform-discounts`). An admin opens it on Adviser answers and
  nowhere else; the views here only name it (`waitingFor: 'tax-ruling'`, also on the first-order setting).
  Free delivery that is switched on earlier starts when the gate opens.
- **Default amount** (`default_threshold_minor`): editable, null until an admin saves (the config
  amount applies: AU A$99.00). It is never null while the switch is on (CHECK), so a later change of
  the Market file cannot lower a live amount. The seller default of a Market with a stored row stays
  as it was stored; only a Market without a row takes the new config amount.
- **One request**: `GET` and `PUT promotions/admin/free-delivery` replace the zone, mode and seller
  routes. A PUT carries the version the admin saw and any of: switch, mode, both defaults, up to 200
  zones and 200 sellers. All of it is saved or nothing; an old version answers
  `promotions.free-delivery-changed` (409). The Market's row is the lock of all of it.
- **A fresh code** (`promotions.free-delivery.change`, bound to the version) is needed when it is
  turned on, when the mode changes, and when the default or the effective amount (own or default) of
  any zone or seller goes down, also by clearing a higher one and also while free delivery is off. Turning promotions back on
  while free delivery is on needs `promotions.platform-funding.approve`.
- An amount is taken only for a zone that is a service area and a seller that exists. An older
  unknown code stays readable (it is not in `areas`) and can be cleared.
- Audit: the settings row with switch, mode, defaults and version; one row per zone and seller with
  the own and the effective amount. A zone's code is free text, which the audit log does not take:
  the row holds the area's id derived from its code (`areaTargetId`, the target of the Service areas
  audit rows), so it names the area also after the amount is gone. Turning promotions on records the
  code it took.
- A PUT that changes nothing in a Market without a row still creates the row (off, with the config
  amounts): it is the lock.
- Deferred: FE-20261226-free-delivery-monthly-limit, FE-20261226-service-areas-super-list.

## Free delivery by area and by seller (2026-12-26)

Settings › Marketing › Free delivery by area is a super list of every service area with the amount
that applies; the same list for the sellers opens from the card of Promotion rules ("Manage
sellers"). The card only counts. Service areas shows each area's amount with a link; that page reads
promotions itself and merges by code, as `sellers` never imports `promotions`. All of it needs
`promotions.promotion.manage`.

- **Routes** (`areas` or `sellers`): `GET promotions/admin/free-delivery/<kind>` (list query contract,
  plus the settings, their version and the regions), `/counts`, `/export` (CSV, XLSX), `POST /bulk`.
- **No SQL join**: names belong to other modules, so the areas (or the approved sellers, at most 5000,
  through `SellersFacade.approvedStoreNames`) are read once and searched, sorted and cut in one place
  (`own-amount-list-flow.ts`) for the page, the counts, the file and "everything that matches".
- **One bulk change** (`set`, `default`, `remove`): at most 1000 rows, all or none, one version, one
  code when any effective amount goes down, one audit row each with a shared `batchId`. The server
  works out what "matching" holds. A dry run counts it, so the dialog names the number also with
  Previous and next, and answers `rowsKey` (a hash of the ids), sent back as `expectedRows`: another
  version or other rows, also as many, answer 409 and change nothing. In the panel, rows ticked
  before somebody else's change are cleared with a notice.
- **Names** are the directory's. A name edited in Settings › Service areas (ADR-0041) does not show
  or search here yet: FE-20261226-free-delivery-edited-area-names.
- **Limits**: over 5000 approved sellers the seller list answers 503
  (FE-20261226-free-delivery-seller-list-limit); a change of 1000 rows holds the settings row for
  about 1.5 seconds, as audit rows are written one by one.
- **Unknown area** (a saved amount whose code is no service area, also an archived one) has a tab of
  its own and is not in All; it can only be removed. Clearing or removing asks first.
- A seller that is not approved is listed only while it has an amount of its own.

## Which stores have an offer (storefront sellers page, phase 3, 2026-12-22)

`promotions.list-store-offers` (rule `anonymous`, in process through `PromotionsFacade.storeOffers`)
answers seller ids with the products aimed at, for the "Has offers now" filter of the buyer site's
store list. It lists only what any buyer gets without doing anything: live, automatic, no code, no
customer group, follower or credit type, no delivery-zone limit, not in test mode, uses, budget and
flash units left, and platform money only where the Market's GST ruling is confirmed. A platform
discount for every store is left out (it says nothing about one store). It never answers a promotion,
a name, a budget or a funding split. Since marketing plan PR 2.6 it carries `terms`, the public words
of the offer, for a seller's own discount only (see "Offers page" below).

## Admin Promotions list and page (marketing plan PR 0.3, 2026-12-24)

- Menu: Marketing › Promotions (`/promotions`, `apps/admin/src/promotions`), for
  `promotions.promotion.view`. The other marketing subjects become pages of their own in that group.
- Super list routes, all read only: `GET promotions/admin/list`, `/counts` and `/export`
  (`promotion-list-flow.ts`). Saved filters: list key `admin.promotions.promotions`, shared by a
  holder of `promotions.promotion.manage` (no new permission).
- One route for both roles. Without `promotions.promotion.manage` a row has `money: null`, a spent
  budget reads as Active, and the review tab, the money filters and the money columns of the file
  are refused (403). A viewer has no page of a promotion, as that page shows money.
- Budget warning (plan R3): `BUDGET_WARNING_PERCENT` is 80. `budgetUse` is `{percent, level}` with
  `ok`, `warning` or `used-up`. The counts answer `budgetWarnings`: running promotions of the whole
  Market at 80% or more, whatever the filters; `budget=warning` lists exactly those.
- The counts also answer `testMode` (the Market has no GST ruling), for the note above the list.
- `GET promotions/admin/promotions/:id` also answers `displayStatus` and `seller` (id and store
  name; the name is null when it cannot be read).
- Commands on the panel: Pause and Resume (one, or Pause on the ticked rows, one request each) and
  the budget of a platform promotion. A higher budget of a shared campaign withdraws its sellers'
  opt-ins; the dialog says so before saving.

## Admin promotion form and test cart (marketing plan PR 0.4, 2026-12-24)

- Pages: `/promotions/new?type=…`, `/promotions/new?from=<id>` (a copy, without the code and the
  dates) and `/promotions/:id/edit`, all for `promotions.promotion.manage`. Code:
  `apps/admin/src/promotions/form`; `promotion-form.ts` is the pure part (fields, checks, body).
- The form makes the eight platform types it groups by goal. Referral and cashback get theirs with
  their own phases; a promotion of a seller is never edited or copied by an admin.
- `GET promotions/admin/form-options`: the Market's currency, zone and limits the form shows.
- `POST promotions/admin/preview-quote` also takes `promotion` (an unsaved one) and `promotionId`
  (the one being edited, which the draft then replaces, with what it already spent). The draft is
  priced as if it were live, by the engine that prices real carts, and nothing is stored.
  `draft.limitedByCommission` says when the commission limit made the discount smaller. The commission is
  the Market's standard rate: no seller's own rate is read or shown.
- Wording (plan R3): a platform promotion that leaves products or sellers out, or that only joined
  sellers take part in, is refused when its name or code says "sitewide" or the like, in English,
  Persian or Arabic (`promisesWholeSite`, code `whole-site-claim`). The check lives in the domain,
  so it also holds for the API and for an edit. A code above `CODE_WARNING_BPS` (10%) only warns.
- `PATCH promotions/admin/promotions/:id` takes `expectedUpdatedAt`; a promotion changed since then
  answers `promotions.invalid-state`. A budget below what was spent answers `below-spent`.
- The type, the code and who pays are fixed after creation. `specialCampaign` is not on the form; an
  edit keeps it.
- Codes tab: "Generate more" posts to `:id/batch-codes` and saves the CSV answer. The codes exist in
  the clear only in that answer.
- Before real use: try the list, Pause, Change budget and this form once against the real API.

## Review queue of seller promotions (marketing plan PR 0.5, 2026-12-24)

- Panel: Catalogue requests › Promotions (`/review?type=promotion`, `apps/admin/src/promotions/review`),
  for `promotions.promotion.manage` (no new permission). The tab shows only where promotions are on:
  the count route answers 404 while they are off. The same review panel opens from the row menu of
  Marketing › Promotions and from the page of a promotion, through `openReviewId`.
- Super list routes, read only: `GET promotions/admin/reviews/list`, `/list/counts`, `/list/export`
  (`review-list-flow.ts`); one entry with its products and the seller's history:
  `GET promotions/admin/reviews/:id`. Saved filters: list key `admin.promotions.reviews`.
- **Rejection reason.** `PUT promotions/admin/reviews/:id` with `REJECT` takes `rejectionReason`
  (`MISLEADING`, `DISCOUNT_TOO_HIGH`, `WRONG_PRODUCTS`, `NAME_OR_TEXT`, `OTHER`) and
  `rejectionNote` (500 characters at most, required with `OTHER`). Both are stored on the review
  entry (migration `20261225111000`), answered to managers and to the seller, whose
  discount page shows them. The audit record holds the reason, never the note.
- A decision is made on the version the admin saw (`promotionVersion`): when the seller changed the
  promotion meanwhile nothing is decided and the panel asks to reload. A rejected promotion never
  comes back; the dialog says so. Pause keeps the entry open.
- Bulk Approve sends one request for each ticked row of the page, each on the version the list
  showed, and names the ones that were not approved. Reject is one at a time, because the seller is
  told why.
- Not shown yet: the products' prices before and after, and how long the price before was charged
  (`FE-20261224-promotion-review-product-prices`). Work queue and dashboard counts are PR 0.8.

## Customer groups at checkout (marketing phase 0, PR 0.2, 2026-12-24)

- **What was wrong.** Checkout has quoted and redeemed under the buyer's own context since package
  T2, but the adapters behind `CustomerGroupMembership` and `ExclusiveCustomers` answered only the
  system actor. Every other caller got "unknown", so a `MANUAL_GROUP` or `SELLER_EXCLUSIVE`
  discount never applied to a real order. The account id was never lost.
- **Now.** For the buyer asking about their own account the adapters call customers' own-account
  reads: `CustomersReadFacade.isOwnGroupMember` and `CustomersCheckoutFacade.ownExclusiveSeller`
  (the read ordering takes the exclusive commission from). An admin's preview, an acting-as session,
  a question about another account and any failure stay "unknown" (no discount, checkout goes on).
- **Unchanged.** Group discounts are the platform's money: nothing is given while
  the adviser topic `platform-discounts` is closed. A seller's exclusive-customer discount is the seller's money and
  does not wait for it. The buyer sees an amount, never the group, the promotion or its name.
- Proved through ordering's own checkout summary and Pay on the real stores:
  `test/db/promotions-customer-groups-checkout.db-spec.ts`.

## Codes used several times and codes for a group (marketing phase 1, PR 1.1, 2026-12-24)

Migration `20261225130200_promotions_multi_use_codes`. Nothing is switched on: both kinds are the
platform's money, so no Market pays them before their adviser topics are open.

- **How often a generated code may be used.** `POST .../batch-codes` takes `maxUses` (1 to 1000) and
  `maxUsesPerAccount` (1 to `maxUses`); both are 1 when left out, which is what every earlier code
  means. They belong to the generating call: each of its codes has the same limits, and they never
  change afterwards (trigger). The summary adds `uses` and `maxUses` over all codes; `used` counts the
  codes that at least one order holds.
- **One row per use.** `promotion_code_uses` holds the Market, tenant, code hash, order, account and
  state, with the redemptions' words: RESERVED (held: the order is placed), CONFIRMED (final: it is
  paid), RELEASED (it was cancelled). Its key is the order, because an order takes one code. It
  replaces `used_at` and `redeemed_order_id` of the code and the index `redemptions_code_live_idx`.
- **The last use.** `claimCode` locks the code's row, then checks the counter (`uses < max_uses`) and
  the account's live uses, and only then adds the row and one to the counter. The CHECK
  `uses <= max_uses` is the backstop. The order that finds no use left gets
  `promotions.quote-changed` with the price without the code. A release gives one use back, once.
- **Codes for one group.** A platform CART_CODE or BATCH_CODE may carry
  `segment: {kind: 'MANUAL_GROUP', groupId}`. Only a member of that group gets the discount, also when
  the code spreads. Membership is asked only for the code that was entered, again at Pay, and an
  unknown answer is "not a member". `maxUsesPerCustomer` or `maxUsesPerAccount` is the limit per member.
  Sellers cannot name a group. Buyers outside the group get the answer of a code that does not exist.
  Since marketing plan PR 5.2 a group may have conditions instead of members added by hand; nothing
  changes here (docs/modules/customers/notes.md, "Groups with conditions").
- **Deploy.** The migration drops `used_at` and `redeemed_order_id`, which the earlier API version still
  reads: after the migration, a quote with a generated code fails there. Bring the migration, the API
  and the worker up together and leave no older node running.
- **Older nodes and rollback.** The earlier version does not know a group on a code, so it would give a
  group code's discount to everybody. Create no group code and no code for several uses until every
  API and worker node runs this version. Before going back to the earlier version, pause those codes
  first. `down.sql` refuses while any of them exists. The panel sends the new fields with every batch, so
  release the admin panel after the API and the workers, and take it back before them.
- **In the admin panel** (2026-12-25). The form of a discount code and of unique codes has the switch "Only
  for one customer group" under Who can use it; turned off, no `segment` is sent and the code is for
  everybody. The test cart then asks whether its customer is in the group. "Generate codes" asks for the
  codes, the orders per code and, above one order, the orders per customer with the same code. It says in
  words what they allow, and when the promotion's own `maxTotalUses` or `maxUsesPerCustomer` is tighter
  (the total counts the codes made before). What is left of a batch is `maxUses - uses`, not `total - used`: `used` counts codes, not uses.

## Personal coupons (marketing phase 1, PR 1.2, 2026-12-25)

Migration `20261225163000_promotions_coupon_grants`: a new table only. This PR owns the personal coupon
for the membership plan too: its packs (membership 3.4) add source `PACK` rows here, no table of their
own. The panel pages came with 1.4.

- **What it is.** A generated code that is one customer's from the start and that nobody sees or types.
  Giving one adds a row to `promotion_batch_codes` (with `max_uses`) and one to
  `promotion_coupon_grants` (customer, source, own end, own amount). The BATCH_CODE promotion alone says
  what it takes off; there is no second calculation and still one code per order.
- **Using it.** The cart sends the coupon's `use` text (`COUPON-<id>`) as its `code`, to the summary and
  to Pay. It is not a secret: for any other account it is a code that does not exist. It is longer than a
  public code may be, so the two never meet.
- **State.** `ready`, `held` (an unpaid order has it), `used`, `ended`, `cancelled` is worked out from the
  use rows and the dates, never stored. A failed payment and a whole refusal by the seller give the use
  back through the release every code has, once, and with the same end. A buyer's return does not.
- **What the owner is told** (Hassan, review of 0.1). The owner gets the real reason (`minimum-spend`,
  `ended`, `own-limit-reached`, `no-saving`, `delivery-not-chosen`), never `not-usable`, so the attempt limit does not count the
  try. Everybody else gets `not-usable`, the same as for an unknown text, and it counts.
- **Routes.** `POST promotions/admin/promotions/:id/coupons` (one customer; `issueKey` makes a repeat
  answer the first coupon), `POST promotions/admin/coupons/:id/cancel`,
  `GET promotions/admin/customers/:id/coupons`, `GET promotions/coupons/mine`. No new permission: giving
  and cancelling need `promotions.promotion.manage`. The panel calls them since 1.4 (see above).
  These routes give source `GIFT` only, within the limits below; `APOLOGY` has its own, with an order.
- **Platform money** (R5). While the promotion's adviser topics are closed the server answers
  `promotions.tax-ruling-pending` for a promotion that is not in test mode. A coupon of a test promotion
  is a test coupon for ever: no real order takes it, the customer never sees it, and it does not become
  real when its promotion leaves test mode.
- **Fresh two-step code.** When one coupon can cost the platform more than `platformBudgetStepUp` (its
  uses times its amount or cap, within the budget).
- **An own amount is a promise.** A coupon given with its own amount keeps it when an admin later lowers
  the promotion's amount or makes it a percentage; the promotion's budget and caps still hold. To stop
  such coupons, pause the promotion or cancel them.
- **A promotion for a customer group cannot give coupons**: the coupon already has its customer.
- **Codes added by the customer** have their own section below.
- **Account deletion** (R22). `PROMOTIONS_PRIVACY_FACADE.forgetBuyer` cancels the open coupons
  (`ACCOUNT_DELETED`) after the memberships step. The rows stay, with the account id only.
- **For the next PRs.** Packs, points and invites call `grantCouponInUnit` with a key per coupon and one
  `sourceRef`. `maxUsesPerCustomer` of the promotion counts over all its coupons, so leave it empty for a
  promotion that gives the same customer several.
- **Deploy and rollback.** An API node without this version answers a coupon as an unknown code; nothing
  is given twice. `down.sql` refuses while a coupon exists.

## Coupons made from points (marketing PR 6.3 B, 2026-12-25)

Migration `20261225186520_promotions_points_coupons`. `loyalty` asks through `PROMOTIONS_POINTS_FACADE`;
there is no route, no permission and no AI tool. Nothing is made while promotions are off, while
the adviser topics of a coupon are closed, or in a Market without `loyalty` (its `maxRewardMinor` is the most one
coupon takes off).

- **What it is.** A personal coupon with source `POINTS`, for one use. Its amount and its **own minimum
  spend** are on the coupon (`min_spend_minor`), and it ends the promised days after the buyer asked.
- **One free delivery** (`free_delivery`) takes one whole delivery charge of one order off, the one where
  the buyer saves most beside the offers that apply anyway, and nothing off the goods. Where every delivery
  is free already it is not used. In the calculation it is a code of the SHIPPING layer (`oneCharge`), so
  it still takes the one code of the order, and it does not stack with the first-order discount (the
  larger applies). The platform pays it; like every free delivery it is outside the commission cap.
  A coupon that pays for nothing changes nothing. While no delivery is chosen (the cart) the answer is
  `delivery-not-chosen`, or `minimum-spend` when the goods are below its minimum.
  Buyers and admins read "Free delivery", never "100% off".
- **The whole amount.** The buyer paid with points, so the amount is not cut to the order's commission
  (`special_campaign` on the promotion; asked of the owner on 2026-12-25). The part of a line a discount may
  take still holds, so a minimum spend close to the amount cuts it (FE-20261225-points-coupon-line-cap).
- **The promotion behind them.** A coupon needs one, so the platform keeps one per Market, "Points
  rewards" (`system_purpose = POINTS_REWARD`, made with the first coupon, no author and no budget: the
  points and the limits of the loyalty program are the limit). An admin can pause and resume it and
  change nothing else. **Pausing is the emergency stop:** no new coupon is made (the points go back), and
  the ones buyers hold do not work until it is resumed; their end dates do not move. No person can give a
  coupon of it or make codes for it, and no marketing campaign can hold it. Cancelling one coupon gives no
  points back (FE-20261225-points-coupon-cancel-paused).
- **Once per redemption.** The redemption id is the coupon's key and is looked up first, so a repeat
  answers the coupon it made, whatever changed since. A refusal is given only when nothing was made;
  everything unclear is an error, and loyalty asks again.
- **Erased buyers.** After the commit the account is looked up; an erased one keeps no open coupon.
- **Deploy.** Migration, then API and workers together, then site and admin panel, all before
  `loyalty.enabled`. An older API node gives such a coupon 1 minor unit off the goods, without its
  minimum, and **uses it up**; an older site leaves a free delivery out of the lists.
- **Rollback of the code.** Press the stop of the points (`loyalty/admin/program/redemption`) and wait until
  no redemption is HELD, pause "Points rewards", wait until no unpaid order holds such a coupon, then roll
  back. `down.sql` refuses while such a coupon or the promotion exists.

## Coupons list and apology coupons (marketing phase 1, PR 1.4, 2026-12-25)

Migration `20261225163600_promotions_apologies`: two new tables and one unique index on
`promotion_coupon_grants`. Admin panel: Marketing > Coupons (`/coupons`) and a Coupons card on the
customer's Overview, code in `apps/admin/src/coupons`.

- **The list** (`GET promotions/admin/coupons/list`, `/counts`, `/export`; saved-filter key
  `admin.promotions.coupons`) puts two things in one order: the platform's code promotions (CART_CODE,
  BATCH_CODE) and the personal coupons. A seller's codes are on the Promotions page only. The
  promotions are read whole, because an admin makes them by hand; the coupons are read by page.
- **No sort by end**: an open coupon ends with its promotion, which the database cannot order by here:
  `FE-20261225-coupons-sort-by-end`.
- **Cost** needs `promotions.promotion.manage`. The cost of a set of codes holds the coupons that were
  given from the same promotion. The customer's id and the filter `customer` need
  `customers.customers.view`; without it a row only says that it is one customer's.
- **An apology** (R9) is a coupon with source `APOLOGY` for a paid order of that customer, with an
  amount, a reason and a note for admins. Only a promotion with a fixed amount can give one, and its
  amount is the most. Permission `promotions.apology-coupon.give`, and `ordering.order.view` because the
  order is read as the admin.
- **Limits.** Market config `promotions.apologyCoupons`: `perOrderMinor` for all apologies of one order,
  `monthlyPerStaffMinor` for one admin in a calendar month of the Market's zone, which counts the
  admin's gifts as well ("Limits of a gift coupon" below). Exactly at the limit is
  within it. What counts: given, waiting and approved ones; not a declined one, nor one whose coupon was
  cancelled before use. Both sums are taken under a row lock (`promotion_apology_locks`: the order, and
  the admin's month), so two at once cannot both pass. A Market without the limits gives no apology.
- **Above a limit** the request is `PENDING` and the customer has nothing yet. Another admin with
  `promotions.apology-coupon.approve` approves it, behind a fresh two-step code, or declines it with a
  reason. Nobody decides on their own (use case and CHECK). A request does not expire and cannot be
  taken back by who asked: `FE-20261225-apology-request-withdraw`.
- **Never to oneself.** Neither a gift nor an apology goes to the customer account of the admin who gives
  or approves it (`promotions.own-account`): identity compares the sign-in emails
  (`identity.customer-account-is-own`).
- **Tax ruling.** While the adviser topics are closed both forms offer test promotions only and say why;
  the server answers `promotions.tax-ruling-pending` for any other.
- **Audit**: apology given, asked for, approved and declined, with ids and amounts and the reason, never
  the note. An account deletion closes the requests that wait and blanks the notes.
- **An account deleted meanwhile.** After the commit of a gift or an apology (given, asked for or approved) the
  platform reads again whether the account is there. If it was erased (an account that is only closed keeps
  its coupons), what a deletion does is done again (`forgetCouponOwner`)
  and the admin is told the customer is not found. The deletion erases the account before it ends the
  coupons, so one of the two always sees the other. If the account cannot be read, the coupon stays and
  `promotions.coupon.owner-unknown` is logged.
- **Cancelling** locks the coupon's code row, as a checkout does, before it reads the uses: a coupon
  that a checkout is taking at that moment is not given back to the limits. The audit row says the
  source, and the order of an apology.
- **Who sees what.** A waiting apology says whose it is only with `customers.customers.view`; the answer
  to a decision never does. Who may decide always reads the order's id, the reason and the note.
- **What the limits do not cover** is in the section on gifts below. The own-account check compares emails, so a second address
  passes it: it is a deterrent, and the audit log is the control.
- **Deploy and rollback.** API and worker first, then the panel: an older worker does not blank the notes
  of a deleted account. After a rollback of the application, and once this
  version runs again, the accounts that were deleted meanwhile need `promotions.forget-coupon-owner`
  once more (safe to repeat; the older version of it leaves the apologies alone). No command runs it for
  an operator: it is a system use case behind `PromotionsPrivacyFacade`, so it takes a small script.
  `down.sql` refuses while there is
  an apology, because the limits would start from zero again.

## Limits of a gift coupon (2026-12-25)

John asked for a limit on the gift coupon an admin gives, like the one of the apology coupon. Migration
`20261225178060_promotions_gift_coupons`: the table `promotion_gift_coupons`, the column `cap_minor` on
`promotion_coupon_grants`, and customer rows in `promotion_apology_locks`.

- **Limits.** Market config `promotions.giftCoupons.perCustomerMonthlyMinor` (AU A$20): what one customer
  may be given as gifts in a calendar month of the Market's zone, whoever gives it.
  `promotions.apologyCoupons.monthlyPerStaffMinor` (AU A$200): what one admin may give in a month, gifts
  and apologies in one sum. A Market without them gives no gift (`promotions.unavailable`).
- **What a gift counts as** is the most it can cost: every use at its full value. A percentage counts at
  its cap, or at the whole budget of its promotion when it has no cap. A promotion that bounds neither
  cannot give a gift. Only a promotion that the platform pays for gives one (a set of codes is always
  one today): an admin never gives a seller's money away. Given, waiting and approved gifts
  count; a declined one and one cancelled before its first use do not.
- **The value is fixed when it is asked for.** The coupon always carries its own amount or its own cap
  (`cap_minor`, applied by `withCouponAmount`), so an edit of the promotion after the gift, or between the
  request and the approval, never raises it. A lower cap on the promotion still holds.
- **Above a limit** the answer is `PENDING` with no coupon, and a note is required. Another admin with
  `promotions.gift-coupon.approve` (protected, in no default role) approves it behind a fresh two-step
  code for that one gift, and only with `customers.customers.view` (a gift names no order, so the customer is what there
  is to check), or declines it with a reason. With one admin account nothing above a limit can be approved.
- **Locks**, always in this order: the admin's month, the customer's month, then the promotion.
- **Routes.** `POST promotions/admin/promotions/:id/coupons` now answers the gift with its `coupon` (or
  null), `GET promotions/admin/gift-coupons/pending`, `POST promotions/admin/gift-coupons/:id/approve`
  and `/decline`. `GET promotions/admin/coupon-options` adds the limits.
- **Other ways to the same money** (many codes at once, a public code, a code for a hand-made customer group
  with one person in it) are held to the limit of one customer below.
- **Account deletion** closes the gifts that wait and blanks the notes, as for apologies.
- **Deploy and rollback.** The migration, then all API and worker nodes, then the panel at once (the old
  panel cannot say that a gift waits). An API node of the version before gives gifts without limits and
  ignores `cap_minor`; a retry that reaches it can give a second coupon, and an apology there does not
  count the gifts of the month. So give no coupon from the panel until every API node is replaced. Gifts
  given earlier in the month of the deploy are not counted. Roll the panel back first. `down.sql` refuses while
  there is a gift.

## Who approves a coupon above a limit (2026-12-27)

For gifts and apologies alike (`application/second-admin.ts`). A new admin account works before anybody has
looked at it, so one person could have been both admins.

- **Who approves** holds the approve key and is a Platform Administrator with a second factor who has had the
  role for 72 hours (identity's `settledPlatformAdmins`), else `promotions.approver-not-settled`. A custom role
  with the key can only decline.
- **Who asked** has held any platform role for 72 hours when it is approved (`adminAccountSettled`), else
  `promotions.requester-not-settled`: it waits, or is declined. So does a request of somebody who is no longer
  an admin. Asking itself is not held up.
- **The code** is for the action `promotions.coupon.approve` and the subject `gift:<id>:<value>` or
  `apology:<id>:<amount>` (what it costs at most; a trigger keeps it as asked). The refusal names it in
  `details.subject`. A code for `promotions.platform-funding.approve` approves no coupon.
- A failed read of identity is `promotions.unavailable`. No code is spent before all of this holds.
- **Deploy:** API nodes, then the panel. An open panel page of before works: it follows the refusal. No migration.

## A promotion that can give one buyer more than a gift (2026-12-27)

A code can be handed to one person, and so can an offer for a hand-made customer group. So a platform
promotion of these kinds is held to the limits of gift coupons (a Market without gift limits has the
limit zero). Above one of them a second admin decides:

- `giftLimits.perCustomerMonthlyMinor`: what one promotion can give one buyer.
- `giftLimits.monthlyPerStaffMinor`: what all promotions one admin made can give one buyer together. It
  counts the real ones that no second admin ever approved and that ran or changed in this calendar month (the
  Market's zone), each with its worth, or with the most one buyer got from it when that is more. So many small codes are no
  way around the first limit. Gifts and apologies have the same number, but are counted apart.

- **What one buyer can get** (`domain/person-worth.ts`, `personWorthOf`): the most one use takes off (the
  amount, or the cap of a percentage, and never more than the limit of one order), times the uses of each
  customer (without that limit, all uses), never more than the budget, times the platform's share. A
  percentage without a cap, or a code without a limit of uses for each customer, is worth the whole budget:
  a batch of codes can all go to one person. Zero in test mode, for a promotion everybody gets without a
  code, and for a seller's own money.
- **When it is asked:** when a promotion is made, and when a change gives one buyer more: a larger worth,
  more uses, or a larger budget (what a buyer got already, and the uses that buyer has left, are weighed
  too), the end of a test, or a run that goes on after it ended (for the limit of all together). Any other
  edit asks nobody, so a limit lowered later stops nothing that runs. Making more codes raises nothing: the
  promotion bounds one buyer.
- **One that nobody could use yet** (new, waiting, or a running test) waits itself: `PENDING_APPROVAL`, which
  gives nothing and cannot be paused or resumed. Every change while it waits closes its row in
  `promotion_approvals` (`REPLACED`) and makes a new one, or none when it is within the limits again and live.
- **One that ran already, or is paused,** is never stopped by this, because buyers hold its codes. A larger budget
  (Change budget) waits in the row (`raised_budget_minor`) while the promotion runs on with the one it has. Any
  other raise is refused with `promotions.raise-needs-approval`: other terms are a new promotion. Any other
  change of the promotion drops the budget that waits. It cannot go back to test mode, and its hand-made group
  is fixed, as what it gave already would no longer be counted.
- **Who decides** holds `promotions.gift-coupon.approve` and did not ask for an approval of it since it was
  approved last (all of these admins, not only the last one). Who made or changed it without needing an
  approval may decide on what somebody else asks for: that is still two people. The rules of the section
  above hold too; the subject of the code is `promotion:<id of the row>:<worth>`, so a change makes a given code
  useless.
- **Approving** puts it live from its start, or sets the larger budget and leaves its state. **Declining** is
  `REJECTED`, for good, or leaves the budget as it is. The gift and apology limits still hold for each
  coupon given from it. The promotion for gift coupons has no limit for each customer as a rule, so it
  waits when it is made and for each larger budget.
- **Races:** the unit locks the promotion, then the row `maker:<admin>` of `promotion_apology_locks`.
- **Not covered:** two admins who each make codes have a limit each. An offer without a code for a very narrow
  delivery zone or product counts as one for everybody.
- **Routes:** `POST promotions/admin/promotion-approvals/:id/approve` and `/decline`; `openApproval` of
  `GET promotions/admin/promotions/:id`. The list finds the ones that wait themselves with the status Waiting approval.
- **Deploy:** migration `20261225192400`, then all API nodes, then the panel. A node of the version before puts
  such a promotion live at once. `down.sql` refuses while there is a row, and runs with the API stopped.

## The buyer referral reward and its review (marketing plan PR 3.3, 2026-12-25)

**The program** (`promotions.referral_terms`, R13 to R17). An admin publishes what both sides get (store
credit, a coupon, points, or several of them), the friend's least first order, the days to place it, the most rewarded friends
of one referrer and a budget for each month. Every publish is a new version that never changes; the newest
says whether new invites are taken.

- A friend keeps the terms of the day they joined, also after a change or a stop. Only the month's budget
  comes from the newest version. An invite made in test mode stays a test, also once the program is real:
  the site never offers a test, so nobody was promised a reward.
- One REFERRAL promotion per Market carries the program: made with the first version, named "Buyer
  referral", paused while the program is off, without a budget of its own. Its row lock orders the versions
  and is held while caps and budget are counted. The general form of promotions no longer makes or edits a
  REFERRAL; friends of an older
  one without versions are still paid by its own rule and budget, and it can still be paused there. The
  carrier cannot be added to a campaign.
- The hard cap per side (AU A$20, credit, coupon and points together), the most friends and the most days stay in
  Market config (`promotions.referral`). A cap lowered later also cuts what is paid under older terms.
- Publishing always needs a fresh two-step code, `expectedVersion` (409 when somebody published first) and,
  for a program out of
  test mode (on or off), the tax ruling. Turning off needs no code. A coupon comes from a running
  `BATCH_CODE` promotion of the platform with a fixed amount; it is given with source `INVITE` and the key
  `referral:<id>:referrer|referee`.
- The cost check (`POST .../preview`) adds both rewards to what the friend's first order can cost anyway (the
  first-order discount) and says how many friends a month's budget rewards and how many example
  orders pay one back (`promotions.referral.costCheck`: order size and card fee). Points have a line of their own. A gift of a
  membership level is not built and adds nothing.
- A reward that was earned but cannot be paid (`BUDGET_USED`, `REWARD_UNAVAILABLE`: its coupon promotion
  ended, paused or ran out) is held for a person instead of refused.
- In test mode the credits are only noted, and no coupon and no points are given.

**Points as a reward** (marketing PR 6.7). A side can get points, alone or beside credit and a coupon.

- Loyalty says what points are worth (`InvitePoints`, one read outside the unit); the version keeps that worth
  (`*_points_worth_minor`, rounded up). It counts in the hard cap per side, the month's budget and the cost check.
- Without a price (no points reward with money in force) points cannot be published at all (`no-price`), and a
  program out of test mode needs the points program open (`not-open`). When loyalty does not answer, a form
  with points is refused with 503; one without points is not.
- When a reward is paid the points are priced again. If they became dearer and the side is over the cap, the
  points are cut first, then the coupon, the credit last. That is the only case in which a friend gets fewer
  points than the terms say.
- While the points program is not open an earned reward with points is held for a person
  (`REWARD_UNAVAILABLE`), and the site offers no such program to new friends.
- The rows of `promotions.referral_points` (insert only, one a side) and the event
  `promotions.referral-points-earned.v1` are written in the unit that marks the referral rewarded.
  Loyalty gives the points from the event.
- The site shows points as a number, never as money: "A$5 and 200 points", and below
  it what the points are called.
  `referral/me` has `earnedPoints` beside `earnedMinor`.

**The return period.** A real reward is not given at the delivery. The referral becomes `WAITING` with the seller
order and `due_at`, the release of that order's payout (commission-payouts' anchor, as for cashback), and the job
`promotions.decide-due-referrals` (every 15 minutes, 25 a run) then reads the order, its payout, the source and
the comparisons as they are, and pays, holds or refuses.

- Goods kept below the first order of the terms: the referral is `PENDING` again without its order, so the
  friend's next order can still count, or `EXPIRED` once the window has ended. A lost dispute refuses it
  (`ORDER_RETURNED`). An order delivered within the window counts, also when its return period ends after it.
- A payout on hold, or a program that may pay nothing now (the tax ruling), is looked at again after 6 hours; a fact
  that cannot be read after an hour. While promotions are off nobody is decided and all wait.
- A `WAITING` friend takes one of the referrer's places for new friends (`apply`), not for the cap itself. Both
  buyers see it as they see `PENDING` and `HELD`. The admin list has the tab "In return period".
- A test does not wait: it only notes the credits, at the delivery. A held referral whose order can still be
  returned cannot be released (`ORDER_ON_HOLD`).
- Known limit: another order of the friend that is delivered while the first one waits is not looked at again when
  the first is returned (FE-20261225-referral-second-order-during-wait).
- Migration `20261225178056_promotions_referral_waiting`; its `down` puts waiting referrals back to `PENDING`, or
  `EXPIRED` past their window. Deploy the API and the worker together, then the panel; the older worker leaves a
  waiting referral alone.

**The review** (`GET promotions/admin/referrals`, a super list; saved filters `admin.promotions.referrals`).
An admin compares again, releases or refuses. The facts a decision needs are answered to the system only, so
a release is a request on the row and the event `promotions.referral-check-requested.v1`; the worker
(`promotions.check-held-referral`) reads the order, its payout, the source and the comparisons again and pays,
or puts the referral back with `lastCheck`.

- A person can overrule a doubt they have seen (same or unknown address, phone, unknown card). They cannot
  overrule a block (one card for both stays a block whatever a later look says): one card for both, another source, goods given back, an order on hold or in a lost dispute, the
  cap, the budget, a coupon that cannot be given, no tax ruling. A release names the last look the admin saw
  (`seenCheckAt`; 409 `promotions.referral-changed` when there was another), and a doubt that is new since stops it.
- Neither of the two people decides their own referral. Who they are is shown only with
  `customers.customers.view`. A refusal is final and works while promotions are off.
- A release whose event was lost can be asked again after 60 minutes. The grant job now also finishes a
  referral credit left PENDING.
- Audited: `promotions.referral-program.published`, `promotions.referral.release-requested`, `.released`,
  `.release-stopped`, `.refused`. Keys, all protected: `promotions.referral.view`, `promotions.referral.decide`,
  `promotions.referral-program.publish`.

- A lowered month's budget holds every friend whose older terms cost more than it leaves.
- **A deleted account gets no reward.** Before a referral is decided the system reads whether both accounts are
  still there (`identity.customer-account-exists`). A side that is gone gets nothing, and `cost_minor` and
  the budget count only what the other one gets. When both are gone the referral expires; a held one cannot be
  released (`NOT_PAYABLE`). What cannot be read is tried again. After the commit the accounts are read once
  more: a coupon given to one that was deleted meanwhile is ended and its store credit fails with
  `promotions.account-deleted`. If that read fails, `promotions.referral.accounts-unknown` is logged with the
  referral's id. In that short moment the cost stays counted for both. A crash right between the commit and
  this second read leaves the coupon open and may still pay the credit: FE-20261225-coupon-of-deleted-account-after-crash.

**The panel** (Marketing > Buyer referral, `apps/admin/src/referrals`): the tab Rewards is the program, its
cost check and its versions; Referrals and Needs review are one super list with two fixed scopes. Turning
new invites off keeps what is typed in the form; turning them on publishes the form. The page of the
promotion that carries the program links here and has no Pause or Change budget.

**Deploy**: API and worker everywhere before the first publish; the API before the panel. Migrations
`20261225177010_promotions_referral_program`, whose `down` refuses once a version is published, and
`20261225177020_promotions_pending_referral_credits_index` (built CONCURRENTLY, alone in its file).

**Rollback of the code after a publish**: turn the program off first. That pauses its promotion, so the
older code takes no invites on it and pays nothing under it. Friends whose order is delivered meanwhile stay
PENDING (the older worker cannot mark them rewarded and retries) and may run out of time.

**For PR 3.4**: do not offer a program in test mode (`testMode` of `GET promotions/referral/me`) to buyers.

## Invite friends on the buyer site (marketing plan PR 3.4, 2026-12-25)

No migration. Buyer site: `apps/web/src/account/invite`, `apps/web/src/invite`.

- **Pages.** `/account/invite` (link, code, QR code, own counts, terms, a box for a friend's code, the invite the
  buyer came by), a card, a reminder and the last "best next step" on `/account/rewards`, and
  `/invite/friend/<code>`, the page a link opens. That page is `noindex`, sends no referrer and is reported to
  analytics as `/invite` only.
- **Reads.** `GET /promotions/referral-offer` (public, takes no code: whether a code exists is answered to
  nobody), `GET /promotions/referral/me` (now also `earnedMinor`, the credit granted and coupons given for
  friends, and `couponMinSpendMinor`) and `GET /promotions/referral/invite` (`canJoin`, and the invite the
  customer came by: `waiting`, `rewarded` or `ended`).
- **Nothing is offered in test mode.** The two new reads answer as if there were no program, and
  `referral/me` says `testMode: true`, also when the Market's tax ruling was taken back
  (the adviser's answer was withdrawn); the site then shows nothing.
- **Only buyers who ordered may invite** (john, 25 Dec 2026). `referral/me` answers `code: null` and stores no code
  until the customer's own first order is paid (`customers.ownLastOrderAt`), because there would be nothing to
  compare a friend's order with. A code nobody has on file is unknown to `apply`, so nothing else checks it. An order
  that was refunded later still counts. Before the first real program, `promotions.referral_codes` of a database where
  the program was tried can hold codes of buyers who never ordered; their friends' referrals wait for a person, as
  before. The page says to order first and shows no link; right after
  that order it can still say so until `customers` has seen the payment. Deploy the site before the API: the older
  site cannot read `code: null`.
- **No reason is given.** A held referral is `waiting`, every other end is `ended`, and a refused code is one
  sentence. The page says that every invite is checked. `expiresAt` is null once there is no order left to place,
  so the page shows no day gone by. A buyer whose invite still waits after that day can infer that it is being
  checked (which the page says of every invite), never why. `canJoin` leaves out the earlier account of R22 on
  purpose. A signed-in buyer who had one can still infer it for themselves: `apply` answers `not-eligible`
  before it looks at the code. No friend is named, and the platform writes to no friend: the
  buyer shares the link.
- **A lost answer.** A second `apply` is refused, so on a refusal the site reads `referral/invite` and says
  "on your account" when the buyer has an invite.
- **A link during an outage.** Only the API's own `promotions.not-found` or `promotions.disabled` leads home with "no
  longer valid". Any other failure keeps the visitor at the link's address with "try the link again in a moment".
- **No code to an analytics tag.** WhatsApp and Email are buttons: Google Analytics can report the address of a
  link that leaves the site, and theirs holds the code.
- **A full referrer.** `apply` now refuses the code of a referrer who has `maxRewarded` rewarded friends, with
  the same `referral-not-eligible`: the friend would order for a reward nobody gets. Friends who joined before
  that still end as `CAP_REACHED`, and so does one whose referrer became full between the look at the code and
  the write: the account's source is that friend's by then and never changes (ADR-0065), so a refusal would
  leave the customer with no invite and no other to use.
- **Tries.** `apply` counts wrong codes with a key of its own (`friend-code`), 10 for an account and 30 for a client
  address in 10 minutes, as discount codes do; a code that exists, a refusal and a text that can be no code are not
  counted. Over the limit it is 429 `request.throttled`, and an unreadable counter refuses the call.
- **Who may join a test.** Only a direct call can, to try the program, and its invite never pays. A real program whose
  tax ruling was taken back takes nobody.
- **One invitation at a time.** The code of a friend's link and the token of a store's link share one place (a
  first-party cookie for a day; the link opened last wins, as an account has one source, ADR-0065). It is
  cleared at sign-out, after use and by "Not now". Nothing is used without a click.
- **Deploy** the API before the site; an older API leaves "We can't show your invites" on Rewards.
- **Before a real program:** the wallet is on when a reward is store credit (buyers cannot see or spend it
  otherwise), and `IDENTITY_EMAIL_MARK_HMAC_KEY_K1` and `PROMOTIONS_CODE_PEPPER` are set on the API and the
  worker. Without the first every friend is refused, without the second there are no codes.

## Codes in the customer's account (marketing phase 1, PR 1.2 part 2, 2026-12-25)

Migration `20261225163500_promotions_saved_codes`: a new table only. `POST promotions/coupons` with
`{ code }` adds a code; `GET promotions/coupons/mine` lists it beside the coupons (`kind: 'code'`). No
site page yet.

- **What a row is.** A note in the customer's list, unique per Market, account and code. It takes no use
  and holds nothing back. A public code is kept as text; a generated one as its hash only, so its text
  cannot be shown again.
- **Using it.** The cart sends the item's `use`: the text of a public code, or `SAVED-<id>`, which works
  for that account only.
- **A single-use code is tied to the account that adds it** (`exclusive`, a unique index over the hash).
  For every other account the summary, Pay and adding it then answer exactly as for a code that does not
  exist, and the try counts. Adding locks the code's row as a redemption does: when an order holds the
  code already, it cannot be added.
- **A code for several orders** (a family card) and a public code stay good for everybody. A code of a
  customer group can be added by its members only.
- **What the owner is told.** As for a coupon: the real reason, never `not-usable`. A family card that
  others have used up is `ended`. Refusals while adding: a reason for a public code that ended or that the
  customer has used up, `own-limit-reached` when an order of their own holds the generated code, and
  `not-usable` for all the rest.
- **Checked when added, and again in the cart.** A customer who leaves the group later, or whose code's
  promotion is outside its hours, keeps the code: the cart then answers `no-saving`. The list leaves out
  what is paused or outside its hours, but does not ask about the group: a former member still sees
  `ready`, so the site shows the cart's answer when it is used.
- **The limit on trying codes** is the cart's own count (`openCodeTry`), so this route gives no second
  allowance.
- **Account deletion** removes the rows. A tied one stays, with the account id only, so that the code ends
  with the account and nobody else can take it.
- **Deploy and rollback.** An API node without this version does not know that a code is tied, so until all
  nodes run it a tied code still works for whoever types it. `down.sql` refuses while a code is tied.

## Choosing a coupon in the cart and at checkout (marketing phase 1, PR 1.3, 2026-12-25)

- **What the buyer sees.** "Your coupons" above the discount code box, in the cart and at checkout: what
  each coupon saves on this cart, the biggest saving first, with Use. A coupon that cannot be used now
  says why in one line and has no button. Nothing is chosen for the buyer. A coupon takes the place of a
  typed code and the other way round: one of either per order.
- **Where the savings come from.** The facade method `couponOffers`, use case
  `promotions.list-coupon-offers` (own resources, customers only, never a controller or an AI tool). It
  reads the cart once and prices it once per coupon with the same `priceCart` as the quote and the
  redemption. The saving is what more comes off than with no code. At most 50 coupons, those that end
  first; used, cancelled, ended, paused and test coupons are left out.
- **Added codes too.** The codes a customer added to their account (PR 1.2, part 2) are in the same list:
  a public one with its text, a generated one by its reference (`SAVED-<id>`).
- **Where the page gets them.** Every `POST orders/summary` answers `coupons` (`null` when they could not
  be read: the summary still answers). The site asks no summary per coupon: summaries have a limit per
  buyer and ask the couriers too. Pay is unchanged and checks the coupon again.
- **Its name.** The page names a coupon by what it gives ("A$5.00 off") and never shows its reference
  (`COUPON-<id>`, `SAVED-<id>`): not in the chip, the total lines, the refusal at Pay or the confirmation.
- **Known limits.** A coupon with a platform share is priced with the commission the order
  had with the code sent beside it, so a cap by commission can differ a little; the summary asked with the coupon is what counts. A cart
  below a seller's minimum order gets no summary, so no coupons either
  (FE-20261130-cart-discount-below-minimum-and-line-discounts).
- **While the adviser topics are closed** what the platform pays for is for tests only, so buyers see no
  coupon of it; a code paid by a seller can show.
- **Deploy.** The API before the site. An older API sends no `coupons` and the site then shows no list.

## The Rewards page (marketing phase 1, PR 1.5, 2026-12-25)

`/account/rewards` on the buyer site (`apps/web/src/account/rewards`): the club level while the club is on,
store credit, coupons and added codes with the code box, and one next step. No migration, no permission.

- **What it reads.** `GET promotions/coupons/mine`, `GET wallet/me` and `GET memberships/me/club`, each on its
  own: one that fails says so and is tried again alone, and an unknown number is never a zero. A part that is
  off, or not built yet (points), is not on the page. Savings and activity: "Savings and activity" below.
- **Added to `coupons/mine`.** `store` (public name and address of the one shop a coupon is good at),
  `canAddCode` (false while promotions are off) and `firstOrder`. No new route.
- **The first-order discount** comes only while an order of this customer would get it: switched on, the tax
  ruling confirmed, enough of the month's budget left for all of it, no earlier order of theirs holding it (an unpaid one
  does), and the customer known to have never ordered. Anything that cannot be read is `null`. It is automatic, so it is never listed as a coupon.
- **Add** takes no use of the code. The added coupon stands first; a refusal is written under the box and the
  code stays in it. A code added before that is used up or ended is refused in words too. **Use** chooses the coupon for the next order (it takes the place of the one before) and
  goes to the cart, or with an empty cart to the coupon's shop, else to `/offers`.
- **The next step** has the first rule only: what ends first within seven days. The page picks it from the
  answers above (`next-step.ts`; FE-20261225-rewards-next-step-server).
- **Store credit at checkout.** `CREDIT_SPENDS_AT_CHECKOUT` (`apps/web/src/account/wallet-api.ts`) is false until
  PR 3.1. Turning it on removes the line "You can't use store credit at checkout yet." and lets the next step
  advise credit that ends soon.
- **The menu.** Rewards has the place of Mondapac Club, with the club on or off. `/account/club` and
  `/account/credit` keep their addresses and mark Rewards in the menu.
- **While the adviser topics are closed** a buyer sees only coupons that a seller pays for, and no first-order
  discount.
- **Deploy.** The API before the site: an older API answers without `canAddCode`, and the page then says that it
  cannot show the coupons.

## What the automatic emails ask (marketing plan PR 5.4, 2026-12-25)

`PromotionsMessagesFacade`, rule `system`, never over HTTP. Its answers follow the Rewards page, so an
email never promises what the page or the checkout would not give:

- `endingCouponOwners`: a page of the customers who may have a coupon or an added code that ends in a
  window (a coupon's own end through `promotion_coupon_grants_open_ends_at_idx`, or its promotion's).
- `endingCoupons`: how many of one customer's are ready and end in the window, and the first end.
  Never which ones.
- `firstOrderOffer`: the first-order discount by `firstOrderFor`. The job has no session of the
  customer, so whether their earlier account was erased (R22) comes from identity's
  `customerAccountReturned`; anything that cannot be read is no offer.

The other two reads of the same emails: legal's `newMarketingEmailAgreements` (who agreed to
marketing email for the first time in a window) and customers' `customersLastOrderedIn` (whose last
order was in a window, without the customers who asked for their account to be deleted).

## Savings and activity (marketing plan PR 3.9, 2026-12-25)

What a buyer saved this year and what they earned and used: a line and the three newest rows on
`/account/rewards`, and both in full on `/account/rewards/history` (also linked from Store credit). No
migration, no permission, no switch: both read what already happened, so they work while promotions are off.

- **`GET orders/savings`** (ordering, `ordering.view-own-savings`). Since 1 January in the Market's time zone,
  on paid orders of the signed-in customer: discounts on goods, discounts on delivery and promo store credit
  spent, with their sum. Cancelled and wholly refunded seller orders are left out, and of the others the
  refunded units and the refunded part of the delivery; their part of a discount is rounded up, so the sum
  never says more than was saved. For discounts a refund still on its way counts as refunded; store credit
  counts until the wallet has really given it back. Orders are the source, not redemptions: a redemption stays CONFIRMED
  after a refund.
- **Store credit in the sum** is promo credit only (gifts, cashback, invite rewards), less what refunds gave
  back (`WalletFacade.ownPromoCreditSpent`). Credit from a refund is the buyer's own money.
- **`GET promotions/rewards/history`** (`promotions.view-reward-history`, `limit` 1 to 50, `cursor`). Coupons
  and codes that paid orders used, and the movements of store credit (`WalletFacade.ownCreditMovements`), in one
  order: newest first, then the higher id. Each source is read after the same cursor, so no row is lost or
  repeated between pages. Credit set aside for an order is no row until it is really taken. A coupon of a
  promotion in test mode is no row.
- **`orderId`** is given only where the order is surely the buyer's own. The credit for an invite carries the
  friend's order in the wallet, so that row has none. `GET wallet/me/history`, which the site does not use, still
  answers it: FE-20261225-wallet-history-friend-order.
- **A part that cannot be read fails its whole answer** (503): a sum or a list with a hole would look complete.
  Only a wallet that is off counts as nothing. The two reads fail apart from each other on the page.
- **A new kind of row** (points in phase 6) goes to `REWARD_EVENT_KINDS`, then to the site; a site that does not
  know a kind leaves the row out.
- **Deploy.** The API before the site; the site first on a rollback. With an older API the page says that it
  cannot show the two parts.

## Goods groups: category, brand and collection (marketing plan PR 2.1, 2026-12-24)

- A promotion is for any product, or for one kind of goods: products, categories (50 at most),
  brands (50) or collections (10). `sellerIds` stays a second condition on top. The kinds live in
  `domain/goods-target.ts`; they are stored as rows of `promotion_targets` (`CATEGORY`, `BRAND`,
  `COLLECTION`), and two kinds on one promotion answer `one-kind-only`.
- A category covers everything under it. A merged category or brand keeps working: its products
  are found under the one that took it. A product added later is covered by itself.
- A collection is a published product showcase whose products are picked by hand (source `chosen`),
  not archived. The published version counts, not a newer draft. The showcase's own dates and pause
  do not: the promotion has its own. Publishing another list changes the promotion too.
- Not allowed (`not-allowed`): any group on a bundle, free delivery, referral or cashback; a
  collection on a seller's promotion or on a campaign that sellers join.
- Facts are read through facades: `CatalogFacade.productGroups` and
  `StorefrontFacade.handPickedProducts`, each with an anonymous and a `system` use case, because
  checkout quotes under the buyer's context and jobs under the system's. They are read outside the
  unit, and only when a live promotion names a group (`application/goods-facts.ts`).
- Fail closed: a fact that cannot be read means the product is not covered, so the cart is priced
  without that promotion. The redemption reads the facts again; a product that left the group
  answers `promotions.quote-changed`.
- Category and brand ids are not checked when a promotion is saved, like product ids: an unknown one
  covers nothing. Collections are checked at create, edit and preview (`collectionIds.N`,
  `not-hand-picked`), and `promotions.unavailable` when storefront cannot answer.
- `POST promotions/admin/preview-quote` takes `insideProductIds`: the products of the test cart that
  stand for the chosen group. The admin form sends one.
- A change of the goods of a joint campaign asks its sellers to join again. A seller sees
  `eligible.scope` `CATEGORIES` or `BRANDS` with `groupIds`; `count` is null then.
  The seller's campaign page says so in words with the number of them, not their names:
  `FE-20261224-seller-campaign-group-names`. `payout-preview` with a sell unit gives the discount
  only when the campaign is for that unit's product.
- The sellers page says nothing about an offer on a group ("has an offer" would need the products of
  every store): `FE-20261224-store-offers-goods-groups`.
- The audit log keeps the kind of goods (`goodsTarget`), never which ones.
- The seller API takes `categoryIds` and `brandIds`; the seller form does not offer them yet. The
  seller panel shows such a discount but does not edit or duplicate it: saved from that form it
  would cover every product of the shop. The approval queue names the goods of one too.
- **Deploy and roll back.** Older code ignores a target kind it does not know, so it reads a group
  discount as a discount on every product. Create no group discount until every API and worker node
  runs this version. Before going back to an older version, pause every promotion that names a
  category, a brand or a collection.
- Merging a category or a brand into another takes its discounts along: they then cover every
  product of the one that took it, also when a seller pays. The merge window does not say so yet:
  `FE-20261224-merge-window-promotion-warning`.
- Who may edit a showcase can change what a collection discount covers, without
  `promotions.promotion.manage`. The showcase does not show it yet:
  `FE-20261224-showcase-used-by-promotions`.
- One category replaced by another leaves no change in the audit log, because only the kind is kept:
  `FE-20261224-promotion-goods-changed-audit`.

## Seller promotions list and form (marketing plan PR 0.6, 2026-12-24)

- Seller panel: Marketing > Discounts (`/discounts`), a super list, one page per discount, and one
  form to create, edit and duplicate. Key `promotions.own-promotion.manage`; an approved seller only.
  While promotions are off in the Market the page says so.
- Types on the form: SELLER_SALE, FLASH_SALE, BUY_X_GET_Y, MULTI_BUY, BUNDLE, CART_DISCOUNT,
  CART_CODE, STORE_FOLLOWER. CUSTOMER_GROUP and CASHBACK show in the list and are changed on
  Marketing > Exclusive perks.
- Reads (`no-store`, the seller always from the session): `GET promotions/seller/list`,
  `/list/counts`, `/list/export`, `/form-options`, `/promotions/:id`. Saved-filter key
  `seller.promotions.promotions`. The tab Waiting holds what waits for approval.
- "You receive": `POST promotions/seller/preview` prices a sample sale with the draft alone through
  the same engine as the cart, and takes this seller's own commission rate off. It saves nothing.
- Approval (R4): the form says before a save that a new seller's discount, or a percentage above the
  Market's threshold, waits for approval. A fixed amount has no percentage: until an admin has
  reviewed it the engine holds it to the threshold, and the form and the sample say so.
- `PATCH promotions/seller/promotions/:id` takes `expectedUpdatedAt`, as the admin route does.
- What an admin paused stays paused (`pausedBy` ADMIN) through every edit of the seller. Before this
  PR an edit above the approval threshold and a second one below it put it on sale again.
- `GET catalog/seller/offers` takes `productIds` (list mode, at most 100, own Offers only), so the
  form can name the products of a saved discount.

## Seller campaigns page (marketing plan PR 0.7, 2026-12-24)

- Seller panel: Marketing > Campaigns (`/campaigns`), the open co-funded campaigns in two groups
  (Joined, Open to join), and one page per campaign: terms, "You receive", own products, Join and
  Leave. Key `promotions.own-promotion.manage`; an approved seller only. No migration, no new key.
- It is not a super list: an admin opens a handful of shared campaigns at a time, far under 50. The
  read is capped at 200.
- These are promotions of type `CO_FUNDED_CAMPAIGN`, not the `marketing` module's campaigns. Those
  are an admin's grouping of promotions and need no answer from a seller.
- `GET promotions/seller/campaigns` also answers `capMinor`, `maxPerOrderMinor`, `combinable`,
  `updatedAt`, `leftAt` and `eligible.productIds` (only products this seller sells, at most 100).
  `leftAt` is when the store was last taken out, by itself or by a change of the terms: the row
  does not say which, so the page names both.
- **Joining agrees to the terms on the page.** `PUT .../opt-in` needs `expectedUpdatedAt` to
  join: without it the answer is `validation.failed`, with another version
  `promotions.invalid-state`, and nothing is joined. The audit entry of the join keeps the version
  (`termsUpdatedAt`). Leaving never needs it.
- **Terms that can cost the seller more take every store out** (`sellerTermsChanged`). New here: the
  end of test mode, and `specialCampaign` switched on (it lifts the limit at Mondapac's commission).
- `GET promotions/seller/payout-preview` also answers `sellerReceivesWithoutMinor`, the same sale
  without the campaign. With a product and size chosen the page sends `offerId` and `variantId`, so
  the tax rate is that product's own; a typed price alone is an estimate and says so. The product
  picker needs `catalog.own-product.view` and `pricing.price.view`; without them the price is typed.
- A running campaign cannot be left by the seller; the dialog says so before joining.
- `minSpend` is not shown: the engine ignores it for these campaigns.
- Where buyers see it: in the cart for most campaigns, because the discount depends on the order's
  commission; on product pages only when every buyer gets the same price (PR 2.5).
- Deferred: FE-20261224-seller-campaign-history, FE-20261224-seller-campaign-notices.
- Before real use: join, leave and "You receive" once against the real API.

## The Marketing menu group of the seller panel (seller panel upgrade PR 0.5, 2026-12-24)

- Seller menu, after Catalogue: Discounts (`/discounts`), Campaigns (`/campaigns`), Invite customers
  (`/invite-customers`) and Exclusive perks (`/exclusive-perks`). Code: `apps/seller/src/nav.ts`; the
  last two pages share the gate `src/server/marketing-page.tsx`. Refer a seller joins the group with
  marketing 3.8. No key, API route or migration changed.
- Invite customers and Exclusive perks were Settings pages. `/settings/invite-customers` and
  `/settings/exclusive-perks` redirect for good (308, `settingsRedirects` in
  `apps/seller/next.config.ts`), the query string kept. Settings has no Customers group any more, so a
  member who holds only the keys of these two pages no longer sees Settings.
- Two or more visible items show as a group, one shows flat: a member with only
  `commission-payouts.earnings.view` gets Exclusive perks alone, with an intro about the lower
  commission only.
- A star (pin) on the old Settings entry of one of the two pages is dropped, because the pin follows
  the menu entry and is kept in the browser. The member pins the page again.
- Deferred: FE-20261224-seller-perks-intro-by-commission-rule, FE-20261224-seller-marketing-menu-icons.

## The offers of a campaign (marketing plan PR 4.1, 2026-12-24)

`marketing` groups the platform's promotions into campaigns (docs/modules/marketing/notes.md). It reads
them through `PROMOTIONS_CAMPAIGN_FACADE.offersOf`, at most 200 ids a call: name, type, funding,
owner, state, dates, budget, spend and how many sellers joined. The use case
`promotions.describe-campaign-offers` needs `promotions.promotion.manage`, because it answers money,
and is refused while promotions are off. An unknown id is left out.

For the campaign budget check, two more methods answer the system actor only: `platformSpendOf` (what the
platform paid through each promotion) and `stopForBudget`, which pauses the live platform promotions of a
campaign whose budget is used up (`promotions.promotion.stopped-for-budget`; paused as by an admin, so
only an admin starts them again). Nothing else here changes a promotion.

## Sale prices on the site (marketing plan PR 2.5, 2026-12-24)

- **What.** Search results, product cards (shelves, showcases, store and brand pages) and the product
  page show a seller's sale as the price. `PromotionsFacade.salePrices(context, units)` answers it for
  at most 200 units; `search` is the only caller (`FacadeSalePrices`). Rule `anonymous`: the answer is
  a price and an end, never a promotion id, name, budget or who pays.
- **No second engine.** Each unit is priced by `calculateDiscounts`, as a cart of one line with one
  unit (`application/sale-prices-flow.ts`), from the same live records, switch, opt-ins and flash
  quota as the cart. Everything stays behind the Market switch; off means no sale anywhere.
- **A price is a promise**, so only what every buyer gets on every unit is shown: SELLER_SALE,
  FLASH_SALE and CO_FUNDED_CAMPAIGN with no code, that combine with other offers. A sale stays in the
  cart only when it has a limit per customer, a maximum discount or a maximum per order; when its
  budget cannot pay for one more unit; when it does not combine; and when a campaign's discount
  depends on the order's commission (FE-20261224-campaign-price-on-product-cards). If an offer that is
  not a promise would win over the sale in the cart, no sale price is shown for that unit.
- **Codes, several items, minimum spend, groups and followers** are never a price.
- **Unknown is no sale.** A failed or late read (1.5 s), a flash quota that cannot be read or another
  currency shows the price without a sale; the page never fails for it.
- **Struck-through price:** promotions' was-price rule (`wasPricesEligible`, one question for a page) decides, as for specials.
  `pricing` knows its own prices only, so the days a sale may have run on the product are taken off
  its days (`daysOnSaleAtMost`, `application/was-price-flow.ts`): a product on sale for the whole
  window has no struck-through price. A record is exact only since its last change (`updatedAt`);
  before that it counts as running for every product of the seller, a part day counts as a whole
  one, and more than 500 sales or a failed read is "no". So a price nobody paid is never struck
  through, and after an edit or a pause a true one may be missing for a while.
- **Guest cart.** `PromotionsFacade.automaticDiscount(context, lines)` quotes a cart without a code
  and without a customer; `GET /cart` carries it as `discount`, so a guest's cart agrees with the
  cards. Before, only a signed-in buyer saw a discount in the cart. Pay prices the order itself.
- The line "buyers see the discount in the cart only" is gone from the admin form, the seller form,
  the seller's discount page and the help text; the help says which discounts show in the cart.
- **Sales of a category, a brand or a collection (PR 2.1)** are shown on the products that are in it
  now, as the cart gives them; a group that cannot be read shows no sale. For the struck-through
  price such a sale counts for every product of the seller: what was in the group earlier is not kept.

## Hours and weekdays (marketing plan PR 2.2, 2026-12-25)

Migration `20261225161050_promotions_hours`. Nothing is switched on: it follows the Market switch.

- A promotion may run only on some weekdays, between two times, or both: `hours: {weekdays, from,
until}`, ISO weekdays and `HH:mm`. Without times it is the whole day; `until` `00:00` is the end of
  the day; an `until` before `from` runs past midnight and belongs to the day it starts on. All seven
  days all day is refused (`always`), so is one time twice (`same-time`). An edit that leaves `hours`
  out, or sends null, removes them. Not for a flash sale, a referral or cashback (`not-allowed`).
- **Whose clock.** The server stamps `timeZone` at every save and refuses one that a caller sends: a
  seller's discount is on the seller's own zone, the platform's and its campaigns on the Market's
  (ADR-0005). A seller without an approved zone gets the Market's; when the zone cannot be read,
  the save answers `promotions.unavailable` and the seller form opens with the hours off. A seller
  that moves keeps the saved zone until it saves the discount again:
  `FE-20261225-promotion-hours-zone-change`.
- **Clock changes.** The rule is what the wall clock shows (`domain/promotion-hours.ts`). A time that is
  skipped never comes, and an hour that is repeated counts both times.
- **One gate.** `listLive` and `listLiveOfTypes` leave out what is outside its hours, so the quote, the
  redemption at Pay, the offers of stores and of the site, and the follower gift all follow. A cart
  whose discount closed before Pay gets `promotions.quote-changed`. A code outside its hours answers
  like any code that cannot be used: `FE-20261225-code-outside-hours-message`.
- The status stays `ACTIVE` outside the hours; the page shows the rule
  (`FE-20261225-promotion-outside-hours-badge`). A slide, popup or page with such an offer is held as
  `outside-hours` and comes back by itself.
- "Try a cart" and "You receive" price the draft as if it were running now.
- A change of the hours of a shared campaign takes its sellers out, as other changed terms do. The
  seller sees the hours, with the Market's zone, in the terms and before joining.
- **Sale price on the site.** Shown only while the sale is in its hours. `endsAt` of the price is the
  first close of the hours (`closesAt`) or the end of the sale, whichever is sooner. For the
  struck-through price every day between its dates counts as a day on sale.
- **Deploy and roll back.** Older code ignores the columns and gives the discount all day. Create no
  promotion with hours until every API and worker node runs this version, and bring the API up before
  the panels. Before going back, pause or change each of them; `down.sql` refuses while one exists.

## Gift with purchase (marketing plan PR 2.3, 2026-12-25)

Migration `20261225164000_promotions_gift_with_purchase` (type `GIFT_WITH_PURCHASE`, column
`gift_product_id`, CHECKs). **Its own switch:** Market config `promotions.giftWithPurchase`, absent
(off) in Australia. Off, nobody can make a gift, the panels do not offer it and a stored one gives
nothing; seller gifts wait for it too. A platform gift also waits for the GST ruling. Code: `domain/calculation/gift.ts` and `gift-offers.ts`.

- **The gift is a normal cart line that the buyer adds.** The promotion takes its price off. Stock,
  delivery, cancel and refund use the paths every line uses; the server never adds a line. The gift
  and the goods that earn it are of one store: the seller's own, or the one store the admin names.
- **Terms.** One product, 1 to 10 units (`get_qty`), a minimum spend and the highest LIST price of one
  unit (`reward_amount_minor`); a unit above it is not the gift. The store must sell the product when
  the gift is made or edited (`not-sold`). Also: goods that count, hours,
  combinable, budget and uses. Not: a code, co-funding, `capMinor`, `maxPerOrderMinor`.
- **Spend** is the goods that count, after item discounts and without the gift units. A line in the
  pool of a buy X get Y, multi-buy or bundle that applied is never the gift.
- **All or nothing.** When a line cap, the seller's maximum, the budget or (platform) the order's
  commission does not cover the whole value, there is no gift. One gift per store and one of the
  platform in an order; the one worth most wins, then the smaller id.
- **The value is spread** over the goods that earned it and the gift, as a bundle is, because a line
  of zero cannot be refunded. Goods A$50.00 with a gift of A$10.00: the goods cost A$41.67 net and the
  gift A$8.33. A return pays back the net of its line; no other line is charged. Later offers read
  their minimum on the goods as before the spread.
- **Checkout.** The summary has `gifts[]` per store: `given`, `earned` (add it and it is free) or
  `spend-more` with `remaining`. `earned` is the same engine run once more with the gift at its
  highest price, never a second rule: every added unit must be free, every other discount must stay
  and the buyer must pay no more. `spend-more` is said only when the same holds for the cart with
  that much more in it. A gift that its store no longer sells is not named. The hints are worked
  out only when a quote asks for them (`giftHints`, the summary alone); when they fail the list is
  empty and the quote stands. The commission loop keeps the last quote that the commission covers,
  so an all-or-nothing flip cannot block Pay.
- **Seller limits.** The headline share is `gift / (minimum + gift)`: above 70 % refused, above 50 %
  or from a new seller it waits for approval.
- **Known limits.** What is left of the budget may be less than one gift while the page still says
  Active (`FE-20261225-gift-budget-below-one-gift`). A store that cannot supply the goods leaves the
  buyer having paid the gift's share (`FE-20261225-gift-kept-when-goods-unavailable`). A guest, and a
  store page, do not see the gift before sign-in (`FE-20261225-gift-shown-before-sign-in`).
- **Before the switch goes on:** the tax adviser's answer on a GST-free cart with a taxable gift and
  the reverse (`FE-20261225-gift-mixed-gst`), and
  `FE-20261225-gift-kept-when-goods-unavailable`. Decided by the owner on 25 December 2026: a buyer
  who returns the goods and keeps the gift gets back the net of the line, so only the gift's share is
  not returned (`FE-20261225-gift-kept-after-return`).
- **Deploy and roll back.** Create no gift until every API and worker node runs this version, and
  bring the API up before the panels and the site. To go back, switch gifts off or pause them, roll
  back the code only and keep the migration: `down.sql` refuses while any gift is stored, also an
  ended one.

## Offers page of the site and of a store (marketing plan PR 2.6, 2026-12-25)

- **`StoreOffer.terms`** says what a store's own automatic discount gives and asks for: the kind, the
  reward, the cap, the largest share of a price the cart lets it take (`maxShareBps`: a fixed amount, and
  a "buy X get Y" whose percent is above it, see below), the minimum spend, the
  quantities (each product of a bundle with its own), the limits per customer and per order, whether
  the units are limited, whether it combines, and its end (with hours: the first close, when sooner). It is `null` for a platform discount, for one the seller does not pay, and for
  a sale that `salePrices` already tells as the price of the product. Never an id, a name, a budget, a
  number of uses or who pays.
- **"Buy 2, get 1 free" over different items:** the cart holds each line to the seller's share. Three of
  one item give one free; a cheaper item on a line of its own is discounted up to the share only
  (70% in Australia). The site says so beside the offer; whether the group should share the limit
  instead is FE-20261225-buy-get-share-over-group.
- **`saleScopes`** (`promotions.list-sale-scopes`, rule `anonymous`, in process only) answers where a
  sale told as a price may apply, without the used-up ones (sellers, and products, categories or brands), so that search can look
  for the goods. It is only a hint: `salePrices` alone decides whether a unit has a sale and what it is.
- **`wasPricesEligible`** takes up to 200 prices in one question and reads each source once.
- Everything stays behind the Market switch: with promotions off the page lists special prices only.
- The page is described in docs/modules/search/search.md "Offers page" and
  docs/modules/storefront/storefront.md "Offers page".

## New or returning customers of a store, and the near-expiry sale (marketing plan PR 2.4, 2026-12-25)

Migration `20261225167000_promotions_shop_customers_near_expiry` (two segment kinds, columns
`pack_date_kind` and `pack_date`, CHECKs). **Two switches of their own,** both absent (off) in
Australia: Market config `promotions.shopCustomerGroups` and `promotions.nearExpirySale`. Off, the
form does not offer the type, nobody can make one, a stored one gives nothing and nothing is asked
about the customer.

**New and returning customers.** Two more segments of `CUSTOMER_GROUP`, for sellers only and paid by
the seller.

- `SELLER_NEW`: the customer never had an order confirmed in this store. An order in another store
  does not count. Always one use per customer.
- `SELLER_RETURNING`: the last confirmed order in this store is at least `segmentMinDays` old. The form
  starts with the Market's `customerGroupReturningDays` and one use per customer.
- The fact is `ownLastOrdersWithSellers` of the customers facade, read from `customers.seller_customers`, once
  per quote, for the sellers that have such a discount and only for a signed-in customer. While the
  read model is behind the customer's newest order the answer is "unknown" and the discount is not
  given: fail closed, never a guess.
- The buyer sees the amount off at checkout. Cards and store pages never show it, because the price is
  not everyone's.

**Near-expiry sale.** A seller's `FLASH_SALE` with `flash.packDate` (`USE_BY` or `BEST_BEFORE`, and the
day). Code: `domain/pack-date.ts`.

- Chosen products and a number of units, as every flash sale. The sale ends by the end of the day on the
  pack, on the clock of the sale. One sale has one date.
- The date cannot be changed after creation (use case, and no UPDATE grant): buyers were told it.
- It is on the seller's own clock (`packZoneOf`): another `flash.timeZone` is refused, because a zone
  further west would sell food past its use-by day.
- **The buyer sees the date with the sale price**: on cards, showcases and the product page
  (`sale.packDate` of the search reads) and on the line in the signed-in cart and at checkout
  (`lines[].packDate` of the summary, with how many of the units have it). Cards and the product page show no sale whose
  date it cannot read. The shopping assistant has no place for the date, so it tells the ordinary price
  (`FE-20261225-assistant-near-expiry-price`).
- **Before the switch goes on:** `FE-20261225-pack-date-checked-at-pay` (Pay compares only the total, so
  a sale of the same amount with another date can take over between the summary and Pay),
  `FE-20261225-pack-date-on-order` (the order and the packing page do not keep the date),
  `FE-20261225-near-expiry-delivery-after-date` (an order can arrive after it) and
  `FE-20261225-pack-date-in-guest-cart`.

**Known limits.** A new account gets the first-order discount again
(`FE-20261225-first-shop-order-new-account`). Until the read models have caught up with a customer's
first paid order, a second one can still count as new or returning; the uses per customer, counted at
redemption under the lock, bound it, and a returning discount without that limit is the seller's choice.
Before `shopCustomerGroups` goes on: `FE-20261225-last-order-counts-cancelled-part`. The admin's test cart does not know the two segments.

**Deploy and roll back.** Switch on only when every API and worker node runs this version, API before
panels and site: an older node skips the two segments but would sell a near-expiry sale without its
date. To go back, switch both off or pause them, roll back the code only and keep the migration.

## Promotions of the dashboard's Next 7 days (dashboard plan PR 3, 2026-12-25)

`promotions.list-promotions-ahead` lists the platform's own promotions (co-funded ones too) that are `ACTIVE`, not in
test mode, and start or end in a window; `CART_CODE` and `BATCH_CODE` are coupons. None while promotions are off. Never
the code, and never a coupon given to one customer. See docs/modules/dashboard/notes.md.

## A used-up first-order budget stops the promise (guest sign-up PR 3.1a, 2026-12-26)

`describeOffer` and `describeSiteOffers` now ask what is left of the first-order budget of the month
(`firstOrderBudgetLeft`, the check My rewards already made): less than a whole discount (the amount, or the cap
of a percentage) and the offer is not `live`, held by `budget-used-up`; `budget-too-small` when the whole budget
is less than one discount, so no month pays it. Every page that follows the discount
stops promising it until the next month. An order still takes what is left, as before. One indexed sum more
per read of this one offer, and none while the tax ruling is open.

## The limits are admin settings (commission, payouts and money settings PR 7, 27 Dec 2026)

Fifteen values of the Market file (`promotions` section) are now dated limits under Settings, Promotion rules:
the most of a line that discounts take, the seller's biggest discount and the one that needs approval, the days a
seller is new, the referral and cashback caps, the card fee of the cost checks, and what an admin gives alone as
apology and gift coupons. The mechanism (`platform/dated-limits`) and its reasons are in ADR-0078.

- **Tables:** `promotions.limit_versions` (one row per change, a chain per setting, protected by a trigger) and
  `promotions.limit_locks`. The hard bounds are in `domain/promotion-limits.ts`, in a CHECK and in the schema of the
  Market file; change all three together, in a new migration. `test/promotion-limit-rules.spec.ts` compares them.
- **Reading:** every flow asks `StoredPromotionsPolicy.inForce` once and passes the settings on. No row: the Market
  file. A failed or damaged read makes the call fail; there is no fallback to the file, because an old, higher
  limit is what somebody just took back.
- **What waits:** a change that gives more, or that counts a lower cost, waits 72 hours. `cashback-seller-min-rate`
  never waits: it gives nothing away and binds sellers only when they save. It may not pass the most cashback, now or
  after a waiting change (`validation.failed`, field code `order`).
- **Second admin:** raising `apology-per-order`, `staff-month` or `gift-per-customer-month` waits for another
  Platform Administrator (`identity.settledPlatformAdmins`: the role for 3 days, with two-step codes), then 72
  hours. Lowering is at once.
- **What is running:** the seller's discount is cut in the quote, cashback and referral rewards when they are
  granted. A seller's promotion that no admin approved is also held to `approval-above-discount`
  (`sellerShareCapBps`), so lowering that cuts running discounts at once. The Follow gift and the offers the site
  tells about promise no more than the cart gives. The days of a friend's first order stay those of the published referral program.
- **The review of high discounts:** `approval-above-discount` is set below `seller-max-discount`, now and after a
  waiting change. Lowering the maximum is never held up by it: every discount is then within what needed no review.
- **An outage is not "promotions off":** when the switch or the limits cannot be read, the quote of the checkout
  answers `promotions.unavailable`, so nobody pays the full price for goods on sale. With promotions off no cart
  and no reward reads the limits.
- **First change of a limit:** the database cannot know the Market file, so for that one row only the application
  makes sure that a raise of a coupon limit has a second admin.
- **Approving one coupon above a limit** still takes any second admin with the key, also a new one, and a code that is
  not bound to the coupon: FE-20261227-settled-second-admin-for-coupons.
- **Card fee of the cost checks:** `marketing` reads it through `PromotionsCampaignFacade.orderPaymentFees`; when it
  cannot be read, the cost preview answers `marketing.unavailable` and never a cost without the fee.
- **Not a setting here:** `platformBudgetStepUpMinor` (when a budget needs a code), the format of codes, and the
  number of promotions a seller may have. They guard this page itself or are technical.

## Claims in the name of a follower gift and in a seller's code (2026-12-30)

- **Fault:** buyers read the name of a seller's STORE_FOLLOWER promotion beside the Follow button, and a gift under the
  approval threshold goes live without a review, so "Halal certified welcome gift" reached buyers unchecked.
- **Rule:** when a seller makes or edits one, the name passes `claimIssues` (`application/name-claims.ts`): the
  Market's certification terms (`certification.matchClaimTerms`, as for store texts) and the shared `hasClaimWordInSellerText`, which
  knows the languages of the site. Either refuses the save: `validation.failed`, field `name`, code `claim-term`. When
  certification does not answer, nothing is saved (`promotions.unavailable`).
- It runs without the exceptions of a language, because the name does not say which one it is in. It is wider
  than certifications: "Islamic New Year gift" is refused too. It is the strictest form of the check, also for glued and split words:
  [claim-words.md](../languages/claim-words.md), "Texts that a seller writes".
- **Codes:** the cart, the saved coupons and the order page name a seller's code back to the buyer, so a new code passes
  the same check (field `code`). A code never changes, so an edit does not ask again.
- **Only this type's name:** no other name a seller writes reaches a buyer (the cart, the offers and the coupons name the
  discount in their own words), so "Halal lamb week" stays a good name for a sale. `NAMED_TO_BUYERS` in
  `domain/promotion.ts` is the list to extend.
- A gift saved before this check keeps its name until its next edit, and an older code can never be edited. Where
  seller promotions already ran without it, read the names of the STORE_FOLLOWER promotions and the sellers' codes
  once, and pause what makes a claim.

## An admin's take-back of cashback and invite rewards (30 Dec 2026)

An admin takes such a credit back in the wallet (docs/modules/wallet/notes.md, "Taking back cashback and invite rewards").
`promotions.record-credit-take-back` hears `wallet.credit-taken-back.v1` and writes it here, so that both books agree.

- It is a row of `credit_clawbacks` with `take_back_id` in place of `refund_id` (exactly one of the two, once per take-back). The wallet took the money
  already: this use case asks nothing of it, and settles the row with the wallet's journal.
- Cashback that a seller paid for: the amount goes back to that seller through the same `recordReturn` as after a refund. While the seller ledger
  does not answer, the row stays `PENDING` and the event is tried again.
- A refund counts it: only what the credit still holds above its new due is asked for. The refund asks the wallet too (`takenBackOfGrant`), so a take-back
  whose event is not handled yet counts as well, and the order of the two events does not matter.
- `referral/me` earned totals and the credit report subtract what was taken back, by a refund or by an admin.
- A take-back of a credit that promotions did not give is `nothing`. A credit not found yet is tried again.
- The credits of a customer (`promotions/admin/customers/:id/credits`) say `takenBackMinor` and `walletGrantId`; the panel's action uses the latter.

Migration `20261225194710`; its `down.sql` refuses while such a row exists. Release with the wallet part, whose notes say when going back is not possible.

## A refused friend referral is opened again (30 Dec 2026)

The Terms and Privacy drafts promise that a person looks at an automatic refusal again. `POST
/promotions/admin/referrals/:id/reopen` (`promotions.reopen-referral`, key `promotions.referral.decide`) takes a
reason and a support ticket and moves a REJECTED referral back to HELD. It pays nothing: a release and the
worker's check still do.

- **A fresh two-step code for that referral** (`promotions.referral.reopen`, subject = its id), never by one of
  the two people. Audited: `promotions.referral.reopened` with what it was refused for and the reason; the
  ticket is on the row only.
- **Once.** The row keeps `reopened_at`, by whom, the reason, the ticket and the old refusal, and the trigger lets no
  second one through. `REOPENED` is added to the hold reasons.
- **One card for both is a doubt after it**, so a person may approve over it (`isReferralBlock(finding, reopened)`).
  Every other block stays. The card stays among the findings, because the last look starts with what the system
  refused it for. Every other doubt is found and shown beside the card (`ReferralCheck` has both), so the worker
  stops a release over one that nobody saw. One admin may open and release (Hassan, 30 Dec 2026: the amounts are
  small and capped); the audit of the release names the findings and who opened it again. A release that was wanted before the refusal is forgotten.
- **The order is kept at every refusal now**, also at a delivery without a return period. Referrals refused there
  before this version have none and cannot be opened again. Such friends are now compared with later ones of
  the same referrer too, as those refused after a return period were already.
- **Release.** Migration `20261225194720_promotions_referral_reopen`, every worker, every API node, the admin panel
  last. An old worker still treats one card as a block, so it only stops the release. The `down` refuses once
  a referral was opened again.
