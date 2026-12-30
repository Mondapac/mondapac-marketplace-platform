# loyalty: the points ledger (marketing phase 6)

Speed mode (CLAUDE.md): no G1/G2 or design document. The owner approved the marketing plan on 24 Dec
2026 («ساخت»); section 10 is the points program. ADR-0065 draws the border: `loyalty` counts points
and nothing else. It never decides who invited whom, gives a coupon or moves money.

**Everything is off.** No points are given in Australia: see "When points are given".

## The ledger (PR 6.1, part 1)

- `loyalty.point_entries` is the ledger, append-only. Kinds: PENDING, FINAL, REVERSAL, SPEND, EXPIRY,
  CORRECTION. The pair (kind, source, step) is unique per Market, so the same fact is never written
  twice. Every row of a purchase carries the version of the rates, the buyer's plan and the rate.
- The source of a SPEND is its redemption: step 0 takes the points once, step 1 gives them back once.
  A CORRECTION has its own row as source (PR 6.6). An EXPIRY names the account and the entry's own number,
  which does not stop a repeat: the lock does, because the account is read again under it.
- `loyalty.accounts` is a buyer's balance: `pending` (can still be sent back) and `available`
  (usable). The row is the lock of every write: `PointsRepository.lockAccount` first, always. Only a
  REVERSAL takes `available` below zero; later points fill it, the buyer never owes money.
- `loyalty.order_points` is one part (seller order) of an order: `given`, `reversed`, and WAITING,
  FINAL or ENDED.
- `loyalty.order_decisions` says once per paid order whether it gave points, and why not. What was
  decided NOTHING is never made up for, also not after the program is turned on.
- `loyalty.program_versions` holds the published rates. A rate is hundredths of a point per major
  unit; rates are by plan ID, because a plan's key is unique only inside its program. In force: the
  latest `effective_from` not after the moment the order was placed, of two the higher version. Never
  before `published_at` (CHECK); PR 6.2 takes both times from the Clock, never from a request. No version is published by a migration.
- The database holds the sums at commit (deferred triggers): an entry goes on from the one before it,
  the account equals its last entry, a part equals its own entries. No row is deleted by anyone, and
  versions, decisions and entries never change.
- The name of the points is not in the code: see "Rates, rewards and the name".

## The numbers

- The amount of an order is the goods after discounts, tax included. It picks the range and is
  multiplied by the rate, less the share paid with store credit. Rounded down once for the whole
  order, then split over the parts by amount (largest remainder).
- After refunds a part keeps `floor(given x unrefunded goods / goods)`: small refunds together never
  take more than one big one, and a full refund ends at exactly zero.

## When points are given (PR 6.1, part 2)

Two locks, both needed: `loyalty.enabled` in Market config (AU false) and the adviser topic
`gifts-and-credit`, which an admin opens by recording the tax adviser's answer; that answer must cover
points too (docs/modules/tax/notes.md, "The tax adviser's answers").

1. **Paid.** `ordering.order-paid.v1` runs `loyalty.earn-order-points`. It reads the order from
   ordering, the rates in force when it was placed, and the plan the buyer was on then
   (`memberships.buyerPlanAt`: the evaluator's own rules at that moment, so the level the buyer was shown), and puts the points in as pending. Whatever it decides is remembered in
   `order_decisions`, so an order paid while the program is off never earns later. When an answer is
   missing (purchases that cannot be read, a module that is down) nothing is decided and it is tried
   again.
2. **Taken back.** `ordering.refund-succeeded.v1` and
   `commission-payouts.seller-order-dispute-decided.v1` run `loyalty.settle-order-points`: a refund takes
   its share, a payment lost in a dispute all of the part. Both also after the points became usable.
3. **Final.** `loyalty.settle-due-points` (every 15 minutes) makes points usable when the payout of the
   seller order is due (delivered and the refund window over, AU 7 or 14 days), no payout hold covers it and no
   refund is on its way. Until then it looks again when the window ends, or once a day.
4. **Lost events.** `loyalty.sweep-points` (every 6 hours) looks 14 days back for paid orders without a
   decision and for final points refunded or lost since. Taking back and giving have 45 seconds each; a
   run that ends before its work is done logs `loyalty.sweep-points.*-unfinished` as a warning.

What to know:

- **One's own shop earns nothing.** A part bought in a shop whose team the buyer's sign-in address
  belongs to, now or before, is left out, also of the amount that picks the range. A person with a
  second address is not found. Staff of the platform earn like any buyer.
- Paid goods that are not known (a line without recorded tax) give nothing for the whole order, with a
  warning in the log. An order in another currency than the rates gives nothing.
- A dispute decision takes the whole part, whoever bears the loss, and it does not come back when the
  bank reverses the loss later: an admin corrects it (PR 6.6).
- A hold on a whole seller also holds the points of its buyers back.
- Points of a refund that is still pending stay pending.
- `LoyaltyModule` is a leaf (customers imports it). What needs ordering, commission-payouts, identity and
  memberships is in `LoyaltyOrderEventsModule`.
- An order that never gets an answer stays without a decision and the sweep's job fails on it every six
  hours. The alert for it (FE-20261225-points-daily-sum-check) must be there before `loyalty.enabled`.
- The plan of a late lookup uses today's published plans, and a pause of the buyer that was lifted since is
  not seen: an order placed during it then earns at the plan of the day.
- Logs carry ids and outcomes only.

## Rates, rewards and the name (PR 6.2)

The admin side, `loyalty/admin/program`. Keys `loyalty.program.view` and `loyalty.program.publish`
(protected). Publishing and cancelling always spend a two-step code (`loyalty.program.publish`) in the
unit that writes; naming the points asks for none.

- **One version holds the whole promise:** rates, rewards and `expiry_months` (points end after so many
  months without a purchase). It is published whole and never changes. `expectedVersion` is the highest
  number, so two admins never overwrite each other; the same promise again writes nothing and asks no code.
- **A loss needs notice (R20).** The days are the law and tax rule `points-notice` (ADR-0076, 30 to 365; it
  starts with 60), read when the page is shown and when a version is published; unreadable: `loyalty.unavailable`. The server compares the draft with the version in force
  (`domain/program-losses.ts`): any lower rate at any order amount, a reward that is gone, off, dearer or
  worse, or a shorter life. Such a version starts on a Market day at least one day more than that later (the day is for
  sending the notices), and keeps its start when the rule changes. The CHECK `program_versions_notice_check` holds the
  least the rule allows, 30 days, whoever writes. The admin
  is never asked whether it is a loss. `loyalty.lossNoticeOn` (AU true) is
  the emergency stop of losses: off, one is refused (`loyalty.loss-notice-off`).
- **Buyers are told by email** (`notifications.points-change-notices`, every 15 minutes, while the change
  waits): every open account with points, waiting or usable, once per version. Loyalty says what gets worse
  (`domain/change-notice.ts`, `LOYALTY_NOTICE_FACADE`); the texts and the sending are described in
  `docs/modules/notifications/points-change-mail.md`. Cancelling the change stops the mails that have not left; nobody is told of the
  cancellation (FE-20261225-points-change-cancelled-mail).
- **One change waits at a time** (`loyalty.change-scheduled`), so every change is compared with what buyers
  have today. A waiting version can be cancelled (`program_cancellations`); its number is never used again
  and it is never in force. One that began cannot be cancelled: publish another.
- **A reward keeps its id** from version to version; its kind and, for a plan, the plan cannot change under
  it. A plan reward carries its own number of free deliveries a month (R18). A plan that was retired
  keeps its rate, and a reward of it may stay; it is not given while the plan is gone.
- **Limits** are Market config: `loyalty.maxRewardMinor` (one reward) and `loyalty.maxReturnBps` (what the
  points of a purchase may give back, also of the points buyers hold from earlier, higher rates). A free
  delivery and a month of a plan have no price, so they cost at least `loyalty.minDeliveryPoints` and
  `loyalty.minPlanMonthPoints`: a mistyped reward would stand for the notice of a loss. Every rate that was ever in force counts, also while the program was off, so a
  mistyped high rate keeps cheap rewards out for good: this fails safe. The cost check prices points by the reward that gives the most money
  for them; free deliveries and plan months have no fixed price and are not in it. The month's figure uses
  reporting's sales of the last 30 days and is left out when those are unknown or not for this admin.
- **The name** is `loyalty.program_names`, the highest version. It counts at once. Nothing can be published
  before there is one. The audit row has the version only.
- Publishing gives no points by itself: `loyalty.enabled` and the tax answer still decide. The rewards
  are written down here; "Points into rewards" says how a buyer gets one.
- What this side asks memberships, reporting and identity is bound by `LoyaltyProgramModule`; until then,
  and while plans cannot be read, it answers `loyalty.unavailable`.

## Points into rewards (PR 6.3)

`loyalty` takes the points and gives them back; the reward is made by the module that owns it. Open only
with both switches of "When points are given". Every kind can be made: store credit (wallet), a coupon and
a free delivery (promotions, "Coupons made from points" in its notes) and months of a plan (memberships). A
kind whose module is not bound answers NOT_AVAILABLE and takes no points.

1. **The request** (`POST loyalty/redemptions`, `application/redeem-flow.ts`). The buyer sends the reward,
   the version whose price was shown, and a `requestKey` per press. Under the lock of the account: the
   same key answers the same redemption; then the switches, the version, the limits per month and year
   (calendar, in the Market's zone), 20 a day at most, and the balance. It takes the points (SPEND), writes
   the redemption with what was promised (HELD) and `loyalty.reward-requested.v1`, all in one unit.
2. **The making** (`application/make-reward.ts`), as the system, right after by the event, and again by
   `loyalty.finish-redemptions` (every minute). A customer's request cannot do it: it never gets a system
   context, which the other modules ask for.
3. **The end:** DONE with the id of what was made, RETURNED with the points back and a reason, or ENDED for
   an erased buyer (points and reward are both gone; a reward that was at that moment being made stays with
   the erased account and is logged as `loyalty.reward-made-after-erasure`). The database checks at commit that a redemption took
   exactly its points and has them back exactly when it is RETURNED.

The buyer never ends with both or neither, by three rules:

- The owner makes one reward per redemption key and looks the key up **before** any other check, so a
  repeat answers what was made.
- `sent_at` is written before the owner is asked. Without it loyalty may give the points back itself. With
  it, only the owner's own final refusal does; after an unclear answer the redemption waits.
- A refusal counts only for the try that is the last one begun (`attempts`), so a slow old answer never
  gives points back for a reward that a later try got. A try asks no owner in the last 30 seconds of its
  two minutes. What is left: an owner that takes longer than that, a later try that is refused, and a wallet
  that changes its answer before the first one runs. The buyer then has both; the log says
  `loyalty.reward-made-after-return` (error). Nobody can take the credit back in the panel yet
  (FE-20261226-points-credit-take-back).

**Before the first try** the buyer is checked (`infrastructure/facade-buyer-checks.ts`): a verified email, no
account opened again after an erasure, no refund on its way and no open dispute among the paid orders of
the last 540 days. An objection gives the points back; the buyer sees EMAIL_NOT_VERIFIED or
ACCOUNT_CHECK, and only the log says which check it was. A check that cannot be read waits. Accounts that share a card are not
found, because no module can say so (FE-20261225-points-shared-card-check). Of a buyer with more than
500 paid orders in that time only the newest 500 are looked at.

**The stop** (`PUT loyalty/admin/program/redemption`, permission `loyalty.program.publish`) is for an
emergency. Off needs no code and no `expectedVersion`, and every press is written; on needs both. While it is off nobody
can redeem, points that were not sent to an owner yet go back, and what was sent waits. The
panel has no button for it yet (FE-20261225-points-stop-button).

**Tries** come after 2, 4, 8 ... minutes, at most 6 hours apart. A buyer who waits for more than 24 hours,
while nothing is stopped, fails the run of the job (`job.failed` in the log; the first time up to 30 hours
after the request).

**Before turning the program off or rolling back:** press the stop only after no HELD row with a `sent_at`
is left, because while stopped nobody asks the owner about it and it waits.

**A new kind of reward** implements `RewardMaker` (`application/ports/reward-makers.ts`) and is bound by a
module of its own, like `LoyaltyCreditRewardModule`. Store credit is promo credit from `wallet.grantCredit`
with the reason `points-reward` and the key `points-reward:<redemption>`; its limits and its end are the
wallet's. ADR-0066 is about spending credit, so it does not ask for a code here; spending this credit
does.

**Months of a plan** (`LoyaltyPlanRewardModule`) are given by memberships; who is offered them and what
stays of an earned level is in `docs/modules/memberships/notes.md`, "Months of a level taken with points".
During the months purchases earn points at that level's rate. How often (R18: Gold at most twice a year) is `perYear` of the reward, and the free deliveries of such a
month are `freeDeliveriesPerMonth`: both are set by the admin in the published version.

**ADR-0073:** the tax answer is the adviser topic `gifts-and-credit`, read through `ConfigLoyaltyPolicy`. Ask
`openProgram` or `openForRequest` (`application/ports/loyalty-policy.ts`) before the unit and pass the settings
in: units do not nest. A job throws when the answer cannot be read, so it never takes a written end of points
off for a fault; a request of a person takes it as closed. Owners check the topic of their own reward too,
after the key.

**Before `loyalty.enabled`:** `IDENTITY_EMAIL_MARK_HMAC_KEY_K1` set on API and worker (without it the check of
the returned account cannot be read, so points are taken and every reward waits; seen in the browser try of
PR 6.4), the stop button, the shared card, an alert on `job.failed` and on the two
`loyalty.reward-made-after-*` lines, the daily check of the sums, the most a free delivery may
cost, what a paused or cancelled coupon gives back, months given to an erased account, the default plan of
the months reward, the "?" panel on phones, and an admin's way to take a points credit back
(FE-20261225-points-stop-button,
FE-20261225-points-shared-card-check, FE-20261225-points-daily-sum-check,
FE-20261225-points-free-delivery-cap, FE-20261225-points-coupon-cancel-paused,
FE-20261225-points-months-erased-account, FE-20261225-points-reward-default-plan,
FE-20261225-points-closed-accounts-retention,
FE-20261226-definition-hint-cut-on-phones, FE-20261226-points-credit-take-back). The release that takes points
credits off Net revenue must be on every node, and its `points-credits` backfill ended (reporting notes,
"Points credits, deploy").
Unused points end since PR 6.7: see "The end of unused points".

## The buyer's pages (PR 6.4)

`GET loyalty/mine` feeds "Points" on `/account/rewards`: balance, points on their way, the rewards with what
stops each, how long points stay, and the newest five redemptions, so that a buyer who closed the window
sees where the points went. `plans` names the plans these speak of. Memberships decides which names a buyer
may read (`MembershipsRewardsFacade.ownPlanNames`: a public plan, one whose months are open to them, the one
they are on), and of a club that is off none by being public. A reward of a plan without a name is not in
the answer; what the buyer already took stays in it.

`GET loyalty/mine/earning` feeds the line on the product page and in the cart. It gives the rates of the
buyer's own level, and the site counts `goods x rate / divisor`, rounded down, as `domain/order-points.ts`
does. The number is an "about", for signed-in buyers only: the line does not know that a share paid with store
credit gives nothing, that goods of the buyer's own shop give nothing, or that the level can change
before the order. A level that cannot be read answers 503 `loyalty.unavailable`, never the base rate, and the
site then says nothing. Both facades of memberships are bound by `LoyaltyPlanRewardModule`
(`BUYER_PLANS`); `LoyaltyModule` stays a leaf.

Rules of the site (`apps/web/src/account/rewards/`):

- The name comes from the setting; the unit is always the plain word "points".
- Before the press the window says the cost, what is left, that the email address must be confirmed and that
  a reward does not turn back into points.
- One `requestKey` per reward, with the version it was first sent for, until its answer is clear. After a lost
  answer Try again, or a new window, asks about the same redemption, also when the prices changed since.
- Points are taken only from the account the page shows. The session is read before the press is sent, and
  the request is never sent again with another session's token (two tabs, two accounts).
- A reward of store credit says when checkout does not take credit yet, and is then never the next step.
- Then it looks at `GET loyalty/redemptions/:id` for about half a minute. A reward that takes longer is said
  to be on its way; the page looks again for about ten minutes and shows it when it is there.
- Free deliveries of a month of a plan are not promised while memberships cannot give them
  (FE-20261225-points-plan-free-deliveries).
- While the program is off, or before the first version, no page says anything about points.

## Activities and missions (PR 6.5)

Points beside those of a purchase, for buyers: the first order, a complete account (a proven email and a
saved delivery address), a purchase from N shops in one month, the first purchase from a shop and from a
main category. The invitation is PR 6.7. A review brings nothing: whether it may is a question of
FE-20261206-reviews-money-incentive.

- **The terms are part of the version** (`program_versions.activities`): each way with its points, how often
  a month and whether it is on; `monthCap`, the most one buyer gets a month from all of them together; and
  `monthBudget`, the most the Market gives. The admin types every number, there is no seed. `null`: none. A
  request that leaves `activities` out keeps those in force, so an older panel takes nothing away.
- **Taking something from them** (off, fewer points, harder, less often, a lower cap) is not a loss of R20:
  what was given stays, nobody is mailed, and it starts on the first day of a Market month
  (`month-start`), so no month changes under way. Together with a loss of R20 it starts on the first of a
  month after the 61 days. The budget is no promise and changes at once.
- **They come only with an order that earns points**, in the same unit, under the same switches
  (`loyalty.enabled`, the tax answer) and never from the buyer's own shop. Whoever completes the account
  after an order gets those points with the next one.
- **"New" means that the buyer kept nothing from it before**: `ordering.purchase-history` reads the newest
  500 paid orders before this one and leaves out parts that were refunded whole; loyalty also leaves out
  a part whose own points were all taken back. The main category of a product is the root of its primary
  category now, also when it is not sold any more.
- **One row per award** (`activity_awards`): what it was for (`subject`: the shop, the category, the month or
  `once`) and what it rests on. The partial unique index lets a subject have one award that is not ENDED.
  It waits, becomes final and is taken back with the parts it rests on: one part, any part of its order, or
  N shops of its month. After it was taken back the same subject can bring points again. An award
  has its own entries (`source_kind` ACTIVITY); a trigger at commit compares the two.
- **The month is the Market's month of the order** (`placedAt`), for the cap, the times and the budget. The
  last points before the cap are given in part. An award that does not fit in the budget is not given and
  is not made up for later; the points of purchases go on. The budget is one row a month
  (`activity_months`) that every such order locks last, for the end of its unit; points that are taken
  back, or end with an erased account, return to it.
- **Buyers who come back after an erasure** get neither the first order nor the account points (R22); their
  page shows both as DONE, also while that cannot be told.
- **"Kept" is what still holds a point.** A small refund of an order that earned one point can take that
  point, and what rests on it, though most of the goods stay. The next order can bring it again.
- `GET loyalty/mine` answers `activities`: the month, what the buyer can still get, and each way with how far
  it is (OPEN, DONE, LIMIT, PAUSED). The preview for the admin has `activityLosses` and
  `cost.activitiesMinor`, the budget priced by the best reward.

The pages:

- **Points program > Earning, "Other ways to earn"**: a row for each way, the most for one buyer and the
  budget with what was given this month. Until a way was published once, the rows hold numbers to change, all
  switched off, and the request says `null`; the budget has no suggestion. The dialog says what a change
  takes away and asks for the first day of a month.
- **`/account/rewards`, "Earn more this month"**: each way with how far the buyer is and, near the most of a
  month, how many of these points are left. A way that is once for good and was never the buyer's is left
  out. The next step names the mission that needs one more store, after what ends within a week and before a
  reward the points are enough for. Against an API without `activities` nothing shows.

Not made up for, by choice:

- An order that was not the first when it was paid stays so when the earlier one is refunded later. An
  earlier order counts also when it earned nothing (store credit, under one point, a used up budget).
- A new category bought from two shops in one order rests on the first of the two parts, and on the whole
  part, not on the line with the product (FE-20261226-points-category-award-by-line).
- FIRST_ORDER reads DONE after an order that was refunded whole, though the next one would bring it: the
  page looks at the last order only. It never promises too much.
- A category that was merged into another, hidden or archived can look new once.

Before a version with missions is published: FE-20261226-points-missions-minimum-spend (one dollar in each
of many shops brings the same points as a real basket), and the owner's number for the monthly budget.

## Members, corrections and what is owed (PR 6.6)

Permissions: `loyalty.member.view`, `loyalty.member.export`, `loyalty.points.correct` and
`loyalty.saved-filter.share` (all protected, platform). The report is read with `loyalty.program.view` and its
level is set with `loyalty.program.publish`. No checked-in role holds the new keys: give them to a role.

**Members.** `GET loyalty/admin/members` is a super list of everybody with an entry in the ledger, with the views
`all`, `usable`, `waiting`, `short` (below zero after a refund) and `closed` (erased buyers, in no other view).
Names and emails come from identity by the admin's own rights and are never kept: without the right to see
customers the list has no names (`names` is `hidden`) and a search finds nobody; when identity does not answer a
search is refused, not empty. A name cannot be sorted by. There is no index on `accounts.available` or
`pending`: every purchase changes them, and without an index PostgreSQL updates the row in place.
`GET loyalty/admin/members/:accountId` is one buyer with the ledger, 25 entries at a time.

**A correction** (`POST …/members/:accountId/corrections`) gives points or takes them, with a reason from a
closed list and a note of 1 to 500 characters. It is a row of `point_corrections` and one CORRECTION entry of the
ledger; the database refuses, at commit, one without the other or with other points. The rules:

- A fresh two-step code each time. Never the admin's own account, and refused when identity cannot say whose
  account it is. "Own" means the customer account with the admin's own sign-in address, as for coupons. Never while the program is not open. Points never go below zero by a correction.
- `requestKey` is made by the page for one press: sent again, it corrects nothing twice. A correction that was
  made answers the same; one that was filed answers `loyalty.correction-waiting` with the number of the request.
- Limits, in market config `loyalty.corrections`: `buyerMonthPoints` (one buyer in a month, by all admins),
  `staffMonthPoints` (one admin in a month, for all buyers) and `maxPoints` (one correction). Given and taken
  points both count up, so taking some back makes no room. AU: 2,000, 20,000 and 50,000 (our numbers).
- Over a month's limit nothing is corrected: a request `loyalty.points-correction` waits in System requests
  (area money, risk high) for a second admin who holds `loyalty.points.correct`, who may not be the one who asked
  nor the buyer. One request of a buyer waits at a time (`loyalty.correction-waiting`). The rules are checked
  again at the approval; approved points count in nobody's month, and have no total of their own. A Market that does not review the area money
  refuses instead (`loyalty.correction-limit`).
- The audit row holds the numbers and the reason, never the note. The note goes when the buyer is erased; that of
  a request stays with the request, where everybody who may read System requests sees it: the page asks for no
  personal data in it (FE-20261226-points-correction-request-note); the two-step proof of a filed
  correction is in no audit row yet (FE-20261226-points-correction-filed-proof-audit).

**What is owed** (`GET loyalty/admin/liability`): the usable points of open accounts plus the points of rewards
that are still being made (HELD). Waiting points can still be sent back, so they stand apart, and so does what
buyers are short of. Money is what the points give when everybody takes the reward with the most money for them;
null while no such reward is in force, because the points then have no price. The balances of the accounts equal
the ledger (checked by the database at every commit), and the two months of movements are added up from the
ledger itself. The sums are read one after the other, so a reward taken in between can count twice until the next
read, and rewards being made are priced like the rest. An admin sets from what amount owed the pages warn (`liability_alerts`, one row a change, no code
because it only warns); `passed` is null when it cannot be said. Nothing is mailed:
FE-20261226-points-owed-level-notice.

**The Customers page** asks `LOYALTY_MEMBERS_FACADE` for the points of a page of customers and for who has
usable points (docs/modules/customers/notes.md).

Before `loyalty.enabled`: FE-20261226-points-correction-own-request-reject (an admin can reject, though never
approve, a request about their own points).

In the admin panel (second PR of 6.6): Points program has three pages, Program, Members and Report, in one
row of tabs; an admin with `loyalty.member.view` alone starts at Members. A correction is made on the page of
the member. The dialog works out from `limits` whether it goes to a second admin and says so before it is sent;
the server decides. One press keeps its `requestKey` until what is asked changes. On Customers the points are a
column to choose (not shown at first, because the eight others just fit 1280 px), a filter, two columns of the
file and a tile. `/points-program/report` warns from the level on, and so does the program page.

Points that end soon are under "The end of unused points", members by level under "Figures for Analytics".

## Figures for Analytics (PR 6.9)

`LOYALTY_REPORT_FACADE.pointsFigures` (`loyalty.view-points-figures`, the caller's own context, rule
`loyalty.program.view`) answers the card of the points program on Analytics > Marketing: null in a Market
without a program, else sums, each with how many buyers it is of, so that reporting can hold back those of 1
to 4. No buyer is named and nothing is stored.

- **The same sums as the report.** What is owed, its money and `passed` come from `liabilityAt`, which the report
  uses too, and `given` and `used` from the read behind its months, over the period asked for. `used` is net
  of points that went back, so it can be below zero in a period; reporting shows that as zero. Its `buyers` are
  those with points used after what went back.
- **End soon**: the usable points of open accounts whose written `ends_at` is still to come. Null while nothing
  ends (`lifeOf`). A purchase takes the end off at once. For up to an hour a written end
  can be out of date after the months of the program change or its switch went off and on.
- **Members by level**: the ledger has no levels. The ids of the members (open accounts with an entry) go to
  `MembershipsFacade.adminBuyerCounts` under the admin's own rights, and only counts come back, for clubs that are on. Null without
  `memberships.member.view`, when it fails, and above 20,000 members (FE-20261226-points-levels-many-members).
- **Cost**, measured with 20,000 members and 400,000 entries of one year, all inside the period: the sums of the
  entries 65 ms, the slowest other read 31 ms (up to about 280 ms for a long period in which few points were used), the ids about 100 ms, the levels about 115 ms, of the 1.5 s a card has.

## The end of unused points (PR 6.7)

Points end when the buyer bought nothing for `expiry_months` of the program: at the end of the same day so
many months after the last purchase, in the Market's zone. All usable points end together, with one EXPIRY
row, and the account goes on.

- **What starts the months again** (`accounts.active_at`): any paid order, also one that earns nothing, one
  paid while the program is off and one refunded later; points an admin gives by hand; and points for an invite. Points taken by
  hand, a redemption and points that come back from one do not. Without a value the account counts from
  `created_at`.
- **`loyalty.end-unused-points`** (every hour) writes `accounts.ends_at` when 30 days are left, and takes the
  points 48 hours after it: an order of the last day may be paid, or its event handled, only later. Buyers
  are told the day itself. An order event that is later still restores nothing; an admin corrects it.
  An end is never written nearer than 30 days, however late it is found, and one that is written never
  comes nearer. So there is always time for both reminders.
- **A refund after the end** takes its share back and undoes as much of the end (an EXPIRY above zero), or the
  same points would go twice. `accounts.ended_points` holds what can still be undone, of points given up to
  `ended_at`. When some points were used and some ended, the ended ones count first, for the buyer. All ends share one number, so with
  a life of a month or two a refund may undo a little of an older end too; never more than really ended.
- **Points that come back** from a reward that could not be made take the end off: 30 days start again. A buyer can repeat
  that, and gains only time.
- **Points on their way** stop it: they are of a purchase that is not over.
- **A published change of `expiry_months`** counts from the day it starts. A shorter life ends nothing before.
- **Nothing ends while no buyer could use points:** the program is off, the tax answer is missing, an
  admin stopped the rewards, `loyalty.lossNoticeOn` is off, or no version with a reward that is
  on is in force. The job then takes every written end off, and later the 30 days start again. A
  reward that is on but that its owner cannot make now does not stop it (FE-20261226-points-end-reward-unavailable).
- **An order from the platform's own shop** counts as a purchase like any other.
- **The reminders** are sent by notifications, about 30 and 7 days before
  ([points-end-reminders.md](../notifications/points-end-reminders.md)). They ask `LOYALTY_ENDING_FACADE`.
  The points end also when a mail never left (FE-20261226-points-end-without-reminder).
- `GET loyalty/mine` has `endsOn`, the last day, and Your rewards shows it in place of how long points stay. `endIsOver`
  is true after it until the points are taken.
- For PR 6.9: "points that end within 30 days" are the accounts with `ends_at`.

## Points for an invite (PR 6.7, part 2)

The buyer referral reward can give points to either side. Promotions decides who earned them and pays for
them out of the invites' budget (docs/modules/promotions/notes.md, "The buyer referral reward"); loyalty
prices them and gives them.

- **The price.** `LOYALTY_INVITES_FACADE.pointsNow` answers whether the program is open, the name of the points
  and what they are worth: the points and money of the reward with the most money for its points, as in "What
  is owed". Null while no such reward is in force.
- **Giving.** `loyalty.give-points-for-invite` hears `promotions.referral-points-earned.v1` and writes PENDING and
  FINAL at once, source kind INVITE, the referral as source and the side as step (0 who invited, 1 the friend).
  They are usable at once, because promotions waits until the friend's order can no longer be returned, and
  nothing takes them back. A repeated event finds the side's entries and does nothing.
- They were promised, so they are given also when the program was turned off between the reward and the event. A
  closed account gets nothing.
- They start the months of "The end of unused points" again, like points an admin gives by hand, for all points
  of the buyer: nobody gets points that end tomorrow.
- **While an admin has stopped the rewards** (the stop of PR 6.3) invites still promise and give points, as
  purchases do: they can be used once the stop is over. A stop that lasts is a reason to turn the invites off.
- They are not in the monthly points budget nor the most a buyer gets for activities: the invites have a budget
  and a cap of their own.
- The member page of the panel reads them in the field `invite` of an entry (`referrer` or `friend`).
- An event that is dead leaves a row in `promotions.referral_points` without entries here
  (FE-20261226-referral-points-not-given-check).

## Extra points a shop pays for (PR 6.8, ADR-0081)

A shop gives extra points on its own goods and pays Mondapac for them. **Closed:** `ClosedShopPointsGate` always says
no, and `loyalty.shopPoints.enabled` is off in Australia.

- **What a shop sets** (`loyalty.shop_terms`, `loyalty.own-shop-points.manage`): whole extra points per major unit, up
  to `maxPerMajor` of the Market (AU 5), on all it sells or on up to 50 products. One arrangement a shop. 0 turns it off,
  also while the gate is closed. Each save is a new version; an order takes the one in force when it was placed.
- **The price** (`loyalty.shop_prices`): what 100 points cost a shop, without tax. An admin sets it with
  `loyalty.program.publish` and a two-step code; until then it is `startPricePer100Minor` (AU A$1.00). A shop keeps the
  price it saved with. The admin route also answers what 100 points are worth to a buyer at most (`worthPer100Minor`):
  above the price Mondapac pays the difference, and a shop could buy points for its friends at a profit.
- **When they are given.** With the points of the order, in the same unit, only on a part that has points of its own.
  Rounded down per part. No points for what store credit paid, nor in the buyer's own shop.
- **They follow their part** (`loyalty.shop_points`): final with it, gone with it. A refund takes back the share of the
  goods they were for: with chosen products, only a refund of those. Entries have the source `SHOP`.
- **The highest price**: at the most points a shop can give, they cost at most half of the goods, before tax
  (`highestPriceFor`; A$10 for 100 points in AU). Above the sale the seller ledger would refuse the charge for good. The
  Market file is refused as well when its start price is higher.
- **The charge** (`loyalty.shop_charges`): written when the points become final, returned in part when a later refund
  takes some back. Posted to the seller ledger after the unit, and again by the job every 15 minutes while `posted_at`
  is empty. Rows that stay empty for hours mean the seller ledger refuses them: see the log of
  `loyalty.settle-due-points`.
- **Points that end unused** give nothing back to the shop (owner decision).
- **An erased buyer**: waiting extra points end without a charge. A refund after the erasure gives the shop nothing
  back: the closed account takes no entry any more.
- **Pages**: the shop sets it on Marketing › Extra points (hidden while closed, except for a shop that still has it on);
  the admin sets the price on the Points program page.
- **What a buyer sees**: `mine/earning?shops=...` answers the shops that give extra points now, for up to 50 shops.

**The tax answers** are recorded under the topic `seller-points` of the tax module. It is on hold, so a confirmed answer
opens nothing yet, and nothing reads it. An answer of `gifts-and-credit` that cannot be read closes a request; the job of an
order tries again.

**Before the gate opens:** the document a shop gets for the charge, the adviser's open answers, `own-registration` and
`seller-points` read in place of `ClosedShopPointsGate` and the topic taken off hold, FE-20261226-shop-points-in-reports and
FE-20261226-shop-points-worth-above-price, and `mine/earning` names only products that are published and that the shop
sells (today a shop can name any product id, which gives nothing).

## Limits an admin sets (commission, payouts and money settings PR 7)

- Seven limits: the most money of a reward, the most a purchase gives back, the fewest points of a free
  delivery and of a plan month, and the three limits of points by hand. The Market file holds the
  starting values; `loyalty.limit_versions` holds the changes (shared rules: `platform/dated-limits`).
  Table at the end of Marketing > Points program; `loyalty.program.view` to see, `loyalty.program.publish`
  to change.
- `ProgramPolicy.program()` stays synchronous and knows no limits. Whoever needs a limit asks
  `ProgramLimitsPolicy.inForce(market)` before a unit, or `inForceInUnit(market)` inside one (the approval
  of a correction). Both throw when the changes cannot be read.
- The four of rewards are checked when a version is published, never when a buyer takes a reward: buyers
  were promised it. So promotions, which makes the coupon, refuses only above the hard maximum
  (`POINTS_REWARD_HARD_MAX_MINOR`).
- Who is a second admin comes through `ProgramPeers.settledAdmins`, bound by `LoyaltyProgramModule`: until
  then, and when identity does not answer, nobody can approve.

## An erased buyer (R22)

The deletion job calls `LOYALTY_PRIVACY_FACADE.forgetBuyer` after identity erased the account: pending
and usable points end with one EXPIRY row and the account closes for good, also when there was none, so
a late order event writes nothing. A redemption that is HELD ends without its reward. The rows stay with ids only. A shortage stays on the closed account.

## Deploy

PR 6.8: migrations `loyalty_shop_points`, `ledger_seller_points_kinds` and `ledger_seller_points_kinds_validate`, then
API and worker together, then the panels. `down.sql` refuses once a price or a shop's terms are saved, or a charge is in
the seller ledger. From the first charge on never roll the code back past it: older code leaves the charge out of the
balance and pays the shop too much.

PR 6.7, part 2: migration `referral_points` (promotions and loyalty), then API and worker together, then the admin
panel and the site, before a program with points is published: an older worker does not know the event, and an
older node cannot read such a program. `down.sql` refuses once points were promised or given; from then on never
roll the code back past it.

PR 6.7: migration `loyalty_points_end`, then API and worker together, then the site. Keep the program off until
every node runs it: an older one does not remember a purchase. `down.sql` refuses while
buyers have points. Do not roll the code back past PR 6.7 while the program is on: older code does not
remember a purchase, so points could end too early later. Turn the program off first, and before it is on
again set `active_at = now(), ends_at = NULL` on every open row of `loyalty.accounts` as the migration role, some
5,000 accounts per transaction, by `account_id`: one update of all holds their locks too long.

PR 6.6: migration `loyalty_corrections`, then API and worker together, then the admin panel. `down.sql` refuses
once a correction exists, and otherwise forgets the level of the warning; from then on never roll the code back past PR 6.6: older code does not blank the notes
of an erased buyer.

PR 6.5: migration `loyalty_activity_points`, then API and worker together, before a version with missions is
published: an older node gives the points of the purchase without them, and never makes up for it.
`down.sql` refuses once an award or a version with missions exists. Once an award exists, never roll the
code back past PR 6.5, fix forward: older code settles and erases without the awards, which then wait for
ever. Turning `loyalty.enabled` off does not help, because settling goes on.

PR 6.4: no migration. API first, then the site; when rolling back, the site first. An older API answers
404 for the earning route, and the site then says nothing.

PR 6.3: migration `loyalty_redemptions`, then API and worker together: an older worker does not know
`loyalty.reward-requested.v1`. `down.sql` refuses once a redemption exists; stop redemptions first when
rolling back the code. The program must be off or stopped until every node runs it. `down.sql` also
forgets the stop: after another up, redemption is on again.

PR 6.2: migration `loyalty_program_terms`, then API and worker together, before the first publication: an
older node does not know cancelled versions. `down.sql` refuses once a version is published.

Migration first, then API and worker together. The purchase events reach loyalty from the first start:
with the program off each paid order leaves one PROGRAM_OFF decision. Turn `loyalty.enabled` on only when
every API and worker node runs this version and rates are published (PR 6.2). Once a version was
cancelled, never roll back past PR 6.2 while `loyalty.enabled` is on: the older code would put the
cancelled version in force and give points at its rates for good. Turn the program off first. Otherwise
rolling back the code is safe: the
older worker knows no loyalty subscription, so deliveries that still wait are marked dead, with an alert,
and after the next deploy the sweep makes up for up to 14 days; `down.sql` loses every
point, so never use it after points were given.
