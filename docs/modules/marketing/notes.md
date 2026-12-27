# marketing: campaigns and the occasion calendar

Speed mode (CLAUDE.md): no G1/G2 document. Source: section 6 and phase 4 of the owner's marketing
plan (in the Project, outside the repo); the owner said «ساخت» on 24 Dec 2026. This note covers PR
4.1 (campaigns, calendar, budget), the site content of a campaign (4.2) and PR 4.3 (campaign links
and partner codes) and the results of a campaign (4.4). Messages (phase 5) come later.

## What a campaign is

One name, one time, one goal and one budget over some of the platform's promotions. Linking a
promotion does not start, stop, price or change it: promotions keep their own dates, budgets and
rules; the one exception is the budget check below, which pauses them. Buyers and sellers see nothing
of a campaign itself; with `marketing.campaignDisplay` on, it decides when its site content shows.
The links have their own switch (below).

- **Kind**: PLATFORM, CO_FUNDED (shared with sellers) or LOCAL (1 to 50 delivery zones). A seasonal
  campaign is one of these made from an occasion template. A seller's own campaign is not built.
- **Delivery zones** are codes of the Market's service areas (ADR-0060), read in the same unit. One
  the Market does not have, or that is archived, is refused at its field (`zones.<n>`, `not-found`)
  on create, for a zone an edit adds, and for every zone when the campaign is planned. An edit may
  keep a zone that was archived since, so a wrong zone never blocks another correction. A failed
  read of the areas writes nothing.
- **Goal**: NEW_BUYERS, REPEAT_ORDERS, BIGGER_BASKET, NEW_SELLERS, CATEGORY_SALES. It only says what
  the campaign is for; the results of PR 4.4 mark the figure of it.
- **State**: the row holds DRAFT or PLANNED. Scheduled, running and ended follow from the dates
  (`campaignStateOf`; the same rule in the repository's `stateWhere`).
- **Changes** name the version they were decided on (`marketing.changed`, 409). The kind is fixed
  once planned, the start once started; an ended campaign is not edited (make a new one from it).
  A running campaign can be ended now; its offers go on by their own terms. Only a draft is deleted.
- **Budget**: minor units in the Market's currency, or null for "no total limit". Planning a budget
  above Market config `marketing.budgetStepUpMinor`, or none, and raising one above it later, spend a
  fresh two-step code (`marketing.campaign-budget.approve`) in the same unit. What happens when
  it is used up is below.
- **Offers**: at most 50, only promotions the platform owns, each in one campaign at most (the
  primary key of `campaign_promotions`). They are read through `PROMOTIONS_CAMPAIGN_FACADE` as the
  caller, so the caller needs `promotions.promotion.manage`; without it, or with promotions off, the
  campaign is shown and `offers.state` says why its offers are not.
- **Not ready**: `domain/readiness.ts` says per offer why (waiting for approval, paused, ended, its
  dates do not cover the campaign, test mode, no seller joined). It never blocks planning.

## Site content (PR 4.2, part 1)

A campaign holds up to 50 landing pages, popups, slides and showcases (`campaign_contents`; a slide
by its own id, with its slider beside it). Unlike a promotion, the same piece may be in several
campaigns: a yearly page is used again.

- **Linking changes nothing** about the content: its own editor keeps its words, dates, approval and
  place. `PUT /:id/content` replaces the set, needs `marketing.campaign.manage`, names the version
  seen and is audited with ids only (`marketing.campaign.content-changed`). An ended campaign takes
  nothing new; what it holds can be taken out.
- **Read as the caller** through `STOREFRONT_CAMPAIGN_FACADE`, outside marketing's unit. Each kind
  needs its own storefront read key: without it (or in an outage) the rows of that kind say why and
  the rest is shown. Adding a piece needs its key; taking one out does not.
- **Not ready** (`domain/content.ts`) says per piece why: not published, waiting for approval,
  paused, ended, archived, gone, its dates do not cover the campaign, no published page shows it (a
  slider or showcase), or a popup of a LOCAL campaign that also shows outside the campaign's zones.
  It never blocks planning.
- **Only popups can be limited to delivery zones.** Pages, slides and showcases of a LOCAL campaign
  show everywhere, and the campaign's page says so.

## Content by the campaign's dates (PR 4.2, part 2)

Owner, 24 Dec 2026: linked popups, slides and showcases show by the campaign's dates. Market config
`marketing.campaignDisplay` turns it on; it is **off** in every Market, and off reads nothing.

- **A campaign only takes away.** The piece still needs its own approval, switch and dates. Held by one
  or more PLANNED campaigns, it shows while at least one of them runs. Held by none, or only by
  drafts, it is not touched. A landing page never waits for a campaign.
- **After the end it stays hidden** until it is in a campaign that runs, or is taken out: the page of
  an ended campaign has "Take all content out…". Back to draft lets it show by its own dates at once.
- **How**: storefront owns the port `CAMPAIGN_DISPLAY`; marketing registers itself and answers only
  the times of planned campaigns, by ids storefront already holds (`marketing.view-content-times`,
  rule `anonymous`, and its `-system` twin). Storefront compares them with the clock on every
  request, so a start or an end acts at once; a changed campaign acts within 20
  seconds, plus the minute a browser may keep a popup answer.
- **Where**: the public popup, the slides of a page, live showcases, and what engagement counts. The
  admin's previews and the showcase health job ignore it: they look at content before it shows.
- **A failed read hides** every popup, slide and showcase of that answer, which is then not cached.
- **The panel says so.** `GET marketing/admin/content-campaigns?kind&ids` answers, for up to 100 popups,
  slides (by the slide's own id) or showcases, the planned campaigns that hold them and `hidden` when
  none runs. Its rules are the read keys of the content (`storefront.popup.read`,
  `storefront.slide.read`, `storefront.showcase.read`), not `marketing.campaign.view`: an editor must
  know why a piece is hidden, and gets only the name, the dates and the state. So the name and dates of
  a planned campaign leave the protected key on purpose; drafts, budgets, goals and links do not. With the switch off it
  reads nothing and the panel shows nothing. The lists and editors name the campaign and its dates
  and add "Hidden by campaign" beside Live; the page of a campaign says when buyers do not see
  a live piece, and an ended campaign calls nothing Ready. A failed read says it could not check.

## The budget check

`marketing.check-campaign-budgets` (rule `system`) runs every 5 minutes per Market and looks at each
started campaign, until a day after its end.

- **What counts** is what the platform pays through each offer from the first check after the
  campaign starts (or after the offer is added) to the last one before it ends. That is up to 5
  minutes at each side, and longer when the worker does not run at that time. After the end the
  offers go on by themselves: only a refund still counts, for a day, and no notice is sent. A refund
  can then stay hidden behind new spend of the same offer, so the number may not go down. Money the
  offer spent before is not the campaign's, a seller's part of a shared discount never is, and a
  refund counts down. What an offer had spent stays counted when it is taken out of the campaign (as
  last read).
- **At 80%** the admins who hold `marketing.campaign.view` get a bell notice
  (`marketing.campaign-budget-alert.v1` to `admin.campaign-budget-alert`); **at the whole budget**
  one more, and the campaign's live offers are paused through promotions' campaign facade, as paused
  by an admin (`promotions.promotion.stopped-for-budget`). Only the platform's own offers can be in a
  campaign, so no seller's own discount is ever stopped.
- **To go on**, an admin raises the budget (with a two-step code above the Market's amount) and then
  starts the offers again. Offers started without a higher budget are paused at the next check.
- The check can be 5 minutes behind, so a campaign can pass its budget by what is spent in that
  time. An offer's own budget has no such gap: checkout enforces it.
- The reading is written over the campaign as it was read and does not raise its version, so it
  neither overwrites an admin's change nor refuses an open form.

## Campaign links and partner codes (PR 4.3)

How an order is tied to the campaign that brought it. Statistics only: nothing here prices, limits,
refuses or pays anything, and no partner is paid automatically.

- **A link** is `/go/<slug>` on the buyer site. The slug is unique in the Market and never changes,
  because it is printed and posted; its label, its page (a path of our own site, never another host
  or a private page) and whether it is on can change, also after the campaign. A campaign has at
  most 50. One that was opened or brought an order is not removed, only switched off.
- **A link always opens its page**, also when it is off, the campaign is over or the Market counts no
  links. An opening **counts** only while the link is on, the campaign runs, the Market counts links
  and the browser sends no `Sec-GPC: 1`. Only a number per link and Market day is kept
  (`marketing.campaign_link_days`): no visitor, address, session or cookie. The route is public and
  rate limited, so the numbers can be pushed up by someone who tries; no money depends on them.
- **A partner code** is a `CART_CODE` promotion of the campaign plus the name of the cook or the page
  it was made for. There is no second code mechanism: promotions price it and hold its limit in all
  and per customer. One promotion has one partner. The code follows its promotion's own dates, not
  the campaign's. The name may be a person's, so it is in no audit entry, log or event. A partner an
  order came from cannot be removed: when a person asks for their name to be deleted, rename the
  partner to something that names nobody.
- **Where an order came from** (`marketing.order_sources`): one row per order, written once by
  checkout after the payment step, through `MARKETING_ORDER_SOURCE_FACADE` and as the customer. It
  keeps every fact: the partner of the code, the last link of the 7 days before, and whether a
  friend's invite brought the buyer (yes or no, never who); an order from none has no row. `sourceOf`
  gives the one source: **the code the buyer typed, then a friend's invite on a first order, then the
  link**. A row says only that the order was placed: results (4.4, 4.5) must leave out unpaid,
  cancelled and refunded orders by the order's own state.
- **A friend's invite** (PR 4.5, part 1) is read from `marketing.account_sources` when the order is
  placed, so checkout tells marketing of every order. Which order was a buyer's first is frozen by
  ordering at its payment, so the invite is kept with every order of that buyer and the reader
  decides: `friendIfFirst` says that the invite takes the order if it was a first one. An invite not
  copied into `account_sources` yet is missed, so let `marketing.move-account-sources` finish once.
  Invites count in every Market with marketing on, also where links are not counted.
- **It never fails an order** and never holds one up: ordering's `FacadeOrderSources` waits one
  second at most, logs `ordering.order-source-lost` with a code (`slow` may still have been stored)
  and goes on. Read this line when the numbers look low.
- **The link of a buyer** reaches checkout as the header `Campaign-Link: <slug>.<unix seconds>` on
  the card payment of an order. Only the site's own server sets it, from a cookie that exists only
  for a buyer who agreed (next point); it is checked again here (known
  link, the campaign ran when it was opened, 7 days). A buyer can forge their own header, which moves
  their own order in the statistics and nothing else.
- **The buyer site** (`apps/web/src/campaign-link`): `/go/<slug>` asks the API for the page
  (`POST marketing/campaign-links/open`) and answers a 302 to a path of the site; an unknown link or
  an API that fails leads to the home page. Only a browser's own navigation counts (`Sec-Fetch-*`; a
  prefetch, a bot or a browser without these headers does not). What is kept of the buyer depends on
  their cookie choice: agreed, the cookie `sf-campaign` for 7 days (HttpOnly, the last link wins);
  not asked yet, nothing is stored and the link travels as `?cl=`, which the page takes out of the
  address into its memory until the bar is answered (it is never reported to Google Analytics); refused, or Global Privacy Control, nothing.
- **The question**: `sf-consent` gains a third part (`.c1` or `.c0`). The site reads
  `GET marketing/campaign-links/counting` and asks only where it is true; there a buyer who chose
  before is asked once more. Refusing later removes `sf-campaign`.
- **Before the switch goes on**: publish the Cookie policy page of the Market, which names this cookie (`/cookie-policy`), and try one
  order through a link on the real site.
- **Switch**: Market config `marketing.campaignLinks.enabled`, off when absent (AU is off). Off,
  nothing is counted and no link is tied to an order; partner codes work, because the buyer typed
  them. The site asks for permission only while it is on (owner decision 24 Dec 2026: a separate
  switch in the cookie bar).
- **Admin panel**: two sections on the page of a campaign (`apps/admin/src/marketing/campaign-links.tsx`),
  read by the browser on their own, so a failure there leaves the rest of the page. Counting is a
  switch per link that saves at once; the address of a link cannot be edited; a page address copied
  from our own site loses its origin. The whole address needs the panel's `storefrontOrigin`; without
  it the table shows `/go/<slug>`. The orders and sales beside them come from the results (PR 4.4).

## Results of a campaign (PR 4.4)

The Results card and the Orders and Sales columns of the link and partner tables read
`GET reporting/admin/campaigns/:id`. `reporting` owns the figures (docs/modules/reporting/notes.md,
"Results of a campaign"); marketing gives it the campaign through `MARKETING_REPORT_FACADE`: its time,
the promotions whose discounts are its own (its own and those of its partner codes) and up to 50,000
sourced orders. Ids only, under `marketing.campaign.view`.

- A partner's order counts when it was placed while the campaign ran: the code follows its promotion's
  dates, not the campaign's. A link's order counts for the seven days a link is remembered, also when
  the buyer then used a partner's code whose own campaign was not running.
- The card is there once the campaign has started, for an admin with `marketing.campaign.view`,
  `commission-payouts.settlement.view` and `promotions.promotion.manage`; Net revenue also needs
  `reporting.delivery-report.view` and is left out without it.
- While the Market counts no links (Australia) the card says so, and the link table has no Orders and
  Sales columns: a zero there would be wrong. Partner codes and discounts are counted as usual.
- The figure of the goal is named. New sellers and the sales of one category are not measured, and the
  card says so.
- Discount cost is not the budget's spend: it has the sellers' part and is less what refunds and
  cancellations gave back.

## Who brought whom (PR 3.2; ADR-0065)

`marketing.account_sources` holds the one source of a buyer account: another buyer (`FRIEND`) or a
shop (`SELLER`). `marketing.seller_sources` holds the one source of a shop, another shop.

- **Claims.** `promotions` (a friend's code) and `customers` (a shop's invite) claim through the
  registry `ACCOUNT_SOURCE_REGISTRY`, which `customers` publishes and `MarketingModule` joins at start.
  They claim after their own checks and before their own row. `held`: it is theirs, now or already;
  `taken`: another came first, and their door answers "not eligible" as before. No claim is made for a
  wrong code, the own code, an old account or a member of the shop's own team.
- **Half-made.** A claim whose door then failed stays. The same code or link works again; another one
  does not. The buyer was brought by the first, so nobody takes a claim over.
- **Older rows.** `marketing.move-account-sources` (every 6 hours, rule `system`) copies the friend
  referrals and the active attributions of buyers without a source; the earlier of two wins. A stored
  source never changes. An attribution an admin rejected is not copied; if it is restored, the next run
  copies it only when the buyer has no source. Until a row is copied, a claim asks both owners first, and a referral is not paid when an invite came before the
  code. The log shows `read` and `added`.
- **Deploy** the worker before or with the API: an old worker does not check the source before a reward.
- **No switch.** The rule only decides which of two existing doors counts, so it holds in every Market.
- **For PR 3.3**: a referral refused here is `REJECTED` with `OTHER_SOURCE`.
- **For PR 3.5**: its use cases live in `marketing` (`sellers` cannot import it). `MARKETING_SOURCES_FACADE.claimOwnSellerSource` as the new shop (it need not be
  approved). Check before it that the referral is valid and that the shop has not sold yet.
- **For PR 4.5 and 6.1**: ask `ACCOUNT_SOURCE_REGISTRY.sourceOf` as the system, after the copy has
  finished once: null also means "not copied yet".

## A shop that brings a shop (PR 3.5)

An approved shop draws an invite code; a new shop names it while it signs up; when the new shop has
sold enough, both have earned what the admin's terms say. Marketing decides **who has earned what**;
the reward is commission not taken (PR 3.6). PR 3.7 and 3.8 are the pages.

- **Switch**: Market config `marketing.sellerReferral.enabled`, off when absent (AU is off). It also
  needs the Market's commission rate. Off, the routes that offer or change something answer
  `marketing.unavailable`; an admin still reads the terms, their cost and every referral, and the hourly
  check goes on with the shops that are in.
- **Terms** (`seller_referral_terms`) are published as versions and never change. A referral finishes
  on the version of the day it joined. `open: false` closes the program for new shops. Each side has
  a rate (basis points, months, the most it saves), an amount off (months to use it), both or
  neither; a rate is never above the Market's commission rate. `shopRateStart` says whether the new
  shop's rate starts at its approval or at its goal; PR 3.6 reads it. Publishing always needs a fresh
  two-step code (`marketing.seller-referral-terms.publish`).
- **The code** (`seller_referral_links`) is 12 random symbols, one live code per shop. A new one ends
  the old; who joined stays. It travels in a request body, so it is in no address and no log. Every
  "no" is one answer: unknown, replaced, a shop that does not sell, a closed program.
- **Joining** is possible before the new shop's first approval only, so a shop that sells can never
  be claimed. The one source (`seller_sources`, ADR-0065) and the referral are written in one unit:
  the first shop named stays. The caller sends the version of the terms it was shown.
- **The goal** is what was delivered between the approval and the end of the goal days, less every refund
  (also one Mondapac paid for) and lost chargebacks, and only once nobody can return it: the released sales of
  commission-payouts (`COMMISSION_PAYOUTS_RELEASED_SALES_FACADE`). The days are calendar days of the
  Market. When the time is over and something delivered in time still waits, the referral waits too,
  and it ends 7 days late at the earliest, because a delivery can reach the ledger late.
- **The two shops are compared** when the goal is reached (R16): the business identifier
  (`SELLERS_BUSINESS_MATCH_FACADE`, the keyed index, never the number) and the bank account
  (`PAYMENTS_ACCOUNT_MATCH_FACADE`, Stripe's fingerprint, read then and never stored). The same one
  is `REJECTED`. The approved files are compared too (phone, contact email, address: one owner?), and
  whether either shop took another bank account after the new one joined, or waits after a change. What cannot be compared, or a shop that does not sell now, is `HELD` for an admin.
  What cannot be read now decides nothing; the next run asks again. A held one is compared
  every hour too: the same shop is rejected and a goal lost to refunds opens it again. A shop that
  sells again is decided by the check, but a doubt about **who is behind the shops**
  (`identity_holds`: a business, bank account or owner that is not known, one owner's contact, a changed
  bank account) stays until an admin settles it, whatever a later check finds and also while the goal is
  lost again; the database refuses `REACHED` before that. An admin can approve only within 24 hours of
  the last whole comparison, with a fresh two-step code (`marketing.seller-referral.decide`).
- **The yearly limit** counts the inviting shop's rewards in a calendar year of the Market; each
  takes a numbered place under a unique key, so two at once never share one. Over the limit the new
  shop still has its reward and the inviting shop has none (`referrerRewarded: false`).
- **States**: `JOINED` (waits for the approval, at most 365 days), `RUNNING`, then `HELD`, `REACHED`,
  `EXPIRED` or `REJECTED`. An admin approves only a held one, and closes any other with a reason, which
  frees its place of the year. Viewing and closing work while the switch is off.
- **The rewards** (PR 3.6) are commission rewards: commission-payouts keeps and spends them
  (`COMMISSION_PAYOUTS_REWARDS_FACADE`, ADR-0067), marketing only decides. `reward_state` is `NONE`, then
  `GIVEN` for a reached one. A run after the one that reached it reads the sales again and compares the two shops again,
  then gives each side the parts of its terms. An admin's approval stands for what they saw; a bank
  account changed after that comparison, or a new doubt, holds it again. While the Market's tax answer
  is not open (the adviser topic `commission`, tax section PR 1.7) nothing is given or compared, and it waits at `NONE`. `giving_since` is
  written before the grant and cleared after it: a run that stopped in between is finished by the next
  one without asking again, and closing it takes back what was given.
- **An early rate** (`shopRateStart: APPROVAL`) starts for a running one after the same comparison
  (`early_rate_at`). A doubt only makes it wait. Missing the goal does not take it back; closing does.
- **Closing takes back** what is left of the rewards of both shops; what orders used or hold stays. The close writes
  `CANCELLING` and `marketing.seller-referral-rejected.v1` in one unit; `marketing.close-referral-rewards` handles it,
  and the hourly check does when that did not come through. A closed one never gets a reward again,
  also when the grant and the close meet. Taking a given reward away needs a fresh two-step code.
- **The admin's list** (PR 3.7) is a super list with a tab per state and a search by the public store
  name of either shop (asked of sellers, at most 200 shops; `searchCapped` says there are more, and no file is made then), or by an id. A shop that is not approved
  yet has no public name: it is found by its id or its inviting shop. The names on the rows come from
  sellers with the caller's own rights; when sellers cannot say, the rows stay and the names are empty.
- **The cost check** (R17, `domain/referral-cost.ts`) adds the most each part of the terms can cost one
  referral and sets it next to what the goal's sales leave: the Market's normal commission, on
  the sales without the tax in their prices as if all were taxed, less the card fees of example orders
  (`promotions.referral.costCheck`; the card fee is a limit an admin changes under Settings, Promotion rules). **Free delivery is not counted**, and the
  answer says so (`leftOut`). It warns (no limit, more than is left, a rate that is not lower, a rate that
  costs before the goal, nobody gets anything) and never blocks a publication.
- **Privacy**: the inviting shop sees a number, the way (`waiting`, `on-the-way`, `reached`, `ended`)
  and dates. Never the other shop's name or sales. One that is held, or reached but not rewarded yet,
  looks like one on its way until its time is over, and `waiting` after it. A sign-up nobody approved
  yet, a last count and a check look the same: `waiting`, with no date and no reason. The invited
  shop's own amount stops at the goal, and it reads `waiting` once it is there without its reward.
- **What a shop sees of its rewards** is read from commission-payouts (`ownCommissionRewards`, own
  shop only), outside the unit. Cancelled ones are left out. Not readable is `rewards: null`, never empty.
- **The seller page** (`apps/seller/src/referrals`, `/refer-a-seller`, Marketing group): code, link, QR,
  the terms in words, the shops it brought, and its own way to the goal when it was invited. The menu,
  search and page hide while `marketing/seller/referral-program` answers `shown: false`: the switch is
  off, or the program is closed and the shop is in no referral. The panel keeps that answer for a minute
  per shop (`referral-program-switch.ts`). Screenshots: `apps/seller/test/referrals-shots`.
- **The link** is `<seller panel>/sign-up#invite=CODE`. The part after `#` never leaves the browser, so
  the code is in no log. The sign-up page takes it out of the address bar, shows who invites
  (`seller-referral-codes/open`) and keeps the code in `sessionStorage` (`mp.invite-code`), only from a link, only
  for this tab and only for the address that signs up with it; signing out drops it, and a new sign-up in the tab, which names the inviting shop, takes it over. Step 1 of the setup fills it in, or takes a typed code or a pasted link, and joins with the
  version of the terms on the page; when none is on it, or it changed, the page shows them and waits for another press
  (seller sign-up PR 4.3, `apps/seller/src/referrals/invite-code*`). The join is no part of the application: it
  withdraws nothing. A refusal can be passed by emptying the field, an outage by another press.
- **Whether step 1 asks** is `marketing/seller/referral-program`, which a shop that is not approved may read too.
  Deploy the API before the panel: an older API refuses that read, and the card stays hidden.
- **Job** `marketing.check-seller-referrals`, hourly. It reads everything afresh, so a missed run
  loses nothing.
- **Figures** (PR 3.10): `marketing.view-shop-referral-figures` counts for Analytics > Marketing who joined
  and who reached the goal in a window, and what is held now, also while the switch is off.
- **Module cycle**: payments reaches marketing through ordering, so `MarketingPaymentsModule`
  (`payments-binding.module.ts`) binds the bank comparison at start. Not bound, nothing is decided.
- **No AI use**: no AI tool may create, approve or change a referral or its terms (ADR-0019 R2).
- **Deploy**: migration, then API and worker together. Before the switch goes on: every API and worker on
  the version of 20261225182150 (one before it loses the refunds Mondapac pays for, and does not take
  rewards back), the pages,
  the code field of the sign-up form, and the owner's terms.

## Occasions

An occasion is a template: name, when it usually falls in words, categories, weeks to prepare,
suggested text. Market config `marketing.occasions` is only the list a Market starts with. Admins add,
change, hide and remove occasions on the Occasions page; what they change is in `marketing.occasions`
(the table), where a row stands in place of the config template with the same key. A template nobody
changed has no row and is version 0, so nothing is seeded and later config changes still reach it.

- The key comes from the first name and never changes; a campaign holds only the key, so a new name shows
  in the campaigns that have it. Two occasions on the list cannot have the same name. At most 50 are on the list.
- **Hidden** (Shown off): not offered to a new campaign and not in the calendar. Campaigns keep it, with
  their dates and state, and the list still filters by it (`earlierOccasions` of the form options).
- **Removed**: only one no campaign has. The row stays (`removed_at`), so its key is never given again.
  The app may not delete rows. Removing one and saving a campaign are serializable units, so a campaign
  never takes an occasion that is being removed; so are adding and editing one, for the name and the limit.
- Each change sends the version seen (409 `marketing.changed`) and is audited as
  `marketing.occasion.added`, `.changed` or `.removed`, without the texts.
- `overBy` has no field on the page: it stays while the words of when it falls stay, and an added
  occasion has none (FE-20261225-marketing-occasion-last-day).

The system never works out a date: an admin confirms the
first and last day of each year (`marketing.occasion_dates`), and until then the calendar lists the
occasion without dates. It stops asking once the occasion cannot be ahead any more: after the config's
`overBy` (`MM-DD`, the last day it can be on in any year), or, for one that moves through the whole
year and has no `overBy`, when less of the year is left than its weeks to prepare. An occasion belongs to the year it starts in. Days are calendar days of the
Market's zone.

## Access

`marketing.campaign.view` and `marketing.campaign.manage`, both platform and protected: a campaign
shows platform budgets, so Support and Viewer do not get them. The same holds for
`marketing.seller-referral.view` and `.manage`. A shop's side is `marketing.own-seller-referral.manage`:
only the Seller Owner has it, as with the invite link for customers
(FE-20261225-seller-referral-default-roles). Every use case refuses an acting-as session. No AI use, and no AI tool may be added that creates or plans a campaign (ADR-0019 R2, R4).

## Routes (`marketing/admin`)

`campaign-list` (super list; `/counts`, `/export`; saved filters under `admin.marketing.campaigns`),
`campaigns` (POST; GET, PATCH, DELETE `?expectedVersion=`; `/form-options`, `/:id/schedule`,
`/:id/unschedule`, `/:id/end`, `/:id/promotions`, `/:id/content`), `calendar?from&to` (at most 400 days and 200 campaigns) and
`occasions/:key/:year` (PUT), `occasions?year=` (GET), `occasions` (POST) and `occasions/:key` (PATCH,
DELETE `?expectedVersion=`); for PR 4.3 `campaigns/:id/links` (GET, POST), `campaigns/:id/partners`
(POST), `campaign-links/:id` and `campaign-partners/:id` (PATCH, DELETE `?expectedVersion=`). Public: `campaign-links/counting` (GET) and
`POST marketing/campaign-links/open`. For PR 3.5: `seller-referral-terms` (GET, POST;
`/preview`: the cost check), `seller-referral-list` (super list; `/counts`, `/export`; saved filters under
`admin.marketing.seller-referrals`), `seller-referrals/:id` (GET) and `/:id/decision` (POST); for shops `marketing/seller/referrals` (GET),
`/referrals/link` (POST), `marketing/seller/referral-program` (GET: whether to show the page) and
`marketing/seller/referral` (GET, POST: the shop's own); public
`POST marketing/seller-referral-codes/open`. All are `no-store`; logs hold codes only.

## Admin panel (`apps/admin/src/marketing`)

- **Campaigns** (`/campaigns`, Marketing group) is a super list with a tab per state; the only bulk
  action is the file. A viewer opens campaigns and gets no command. Edit, Schedule, Back to draft,
  End now and Delete show only in the states that allow them, and each sends the version seen.
- **A campaign** (`/campaigns/:id`) shows its promotions with what is not ready and why, the budget,
  the goal and the time. Promotions are chosen in a dialog that searches the platform's own ones and
  saves them as a set. The site content is a card and a dialog of its own (`campaign-content-*`):
  a kind the admin may not read is not offered and stays as it is. The parts of 4.3 and phase 5 go
  on this page.
- **The form** (`/campaigns/new`, `/campaigns/:id/edit`) always saves a new campaign as a draft.
  `?from=` copies the plan without its time and promotions. `?occasion=&year=` takes the confirmed
  days of the occasion and leaves the times empty while no admin confirmed them. Times are on the
  Market's clock.
- **The calendar** (`/campaigns/calendar?year=`) draws one year of campaigns and occasions as bars
  that are hidden from screen readers: each row has its dates in words. The dates of an occasion are
  confirmed here.
- **Occasions** (`/campaigns/occasions?year=`, from the calendar and the form) lists the occasions with
  their days in one year, in December the next one. Shown saves at once; Add and Edit open a dialog that
  can also confirm the days of that year; the bin is off for an occasion that campaigns have.
- The bell notice about a budget opens the campaign. Screenshots: `apps/admin/test/campaigns-shots`.
- **Seller referral** (`/seller-referral`, `apps/admin/src/seller-referral`, PR 3.7) has the tabs Reward and
  the list's states. The first form offers no amounts, because a Market's currency decides them. The
  cost card asks the API again as the terms change and only warns. A decision stays with the row its dialog
  opened on, and waits while the list is read again. The page shows the stored `status`, not the
  softer words a shop reads. Screenshots: `apps/admin/test/seller-referral-shots`.

## Email consent per kind (PR 5.1)

The customer chooses offers, news, cart reminders and review invitations one by one; `legal` holds the
consent and `notifications` asks it before each mail. Switch: Market config
`notifications.emailKinds.enabled`, off for AU. A campaign mail (5.3) is of the kind `offers` or
`news`. Text: docs/modules/legal/notes.md, "Consent per kind of marketing email". The emails of a
campaign: docs/modules/marketing/campaign-emails.md.

## Campaigns of the dashboard's Next 7 days (dashboard plan PR 3)

`marketing.list-campaigns-ahead` (key `marketing.campaign.view`, platform admins only) lists `PLANNED` campaigns that
start or end in a window, and their `SCHEDULED` emails and notifications by `send_at`, under the campaign's name and id.
An email that waits for a second person is not listed, nor one of a channel that is off or in test. See docs/modules/dashboard/notes.md.

## Later

- FE-20261224-marketing-link-counting-switch: a panel toggle in place of the Market config switch.
- FE-20261224-marketing-order-source-retention: how long the rows of old campaigns are kept.
- FE-20261225-marketing-occasion-last-day: no last possible day for an occasion an admin adds.
- FE-20261224-marketing-occasion-twice-a-year: a moving occasion can start twice in one year.
- FE-20261224-marketing-slide-offer-state: a slide that follows an offer is judged without the offer.
- FE-20261225-marketing-campaign-dates-in-calendars: the popups calendar, the slider schedule and the
  sliders list still go by a piece's own dates.
- When the campaigns' times cannot be read (only with the switch on), every popup, slide and showcase
  of that answer is hidden, also those in no campaign and the fallback slide, so the top of the home
  page is empty until the next read. Before the switch goes on, connect an alert to the log line
  `storefront.campaign-display.unavailable` (FE-20261225-campaign-display-unavailable-alert).
- FE-20261225-seller-referral-default-roles, FE-20261225-seller-referral-buyer-check,
  FE-20261225-seller-referral-own-link-history and FE-20261225-seller-referral-notices: what the shop
  referral leaves for later. Before the switch: FE-20261225-seller-referral-sign-up-code
  and FE-20261225-seller-referral-rejected-date.
- Before PR 3.6 pays a reward: FE-20261225-seller-referral-reward-guards and
  FE-20261225-seller-referral-platform-refunds. Before the switch: FE-20261225-seller-referral-check-alert.
- FE-20261225-stop-copying-older-sources: end the copy job once no older row is left.
- PR 4.2, part 2 (owner, 24 Dec 2026): a linked popup, slide or showcase shows only while a planned
  campaign that holds it runs, behind a Market switch that starts off.
- The "running campaigns" line of the Analytics marketing cards comes with the cards themselves.
