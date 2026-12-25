# loyalty: the points ledger (marketing phase 6)

Speed mode (CLAUDE.md): no G1/G2 or design document. The owner approved the marketing plan on 24 Dec
2026 («ساخت»); section 10 is the points program. ADR-0065 draws the border: `loyalty` counts points
and nothing else. It never decides who invited whom, gives a coupon or moves money.

**Everything is off.** No points are given in Australia: see "When points are given".

## The ledger (PR 6.1, part 1)

- `loyalty.point_entries` is the ledger, append-only. Kinds: PENDING, FINAL, REVERSAL, SPEND, EXPIRY,
  CORRECTION. The pair (kind, source, step) is unique per Market, so the same fact is never written
  twice. Every row of a purchase carries the version of the rates, the buyer's plan and the rate.
- What the next parts must change here: the CHECK on the source of SPEND and CORRECTION names the
  account and the entry's own number, which does not stop a repeat. PR 6.3 (spending) gives SPEND its
  own source, so that one reward takes points once; 6.5 and 6.7 do the same for their kinds.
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

Two switches in Market config, both needed: `loyalty.enabled` (AU false) and
`promotions.gstRulingConfirmed`, the one tax answer for every reward the platform pays. The adviser's
answer must cover points too. No code flips either.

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
- **A loss needs 60 days (R20).** The server compares the draft with the version in force
  (`domain/program-losses.ts`): any lower rate at any order amount, a reward that is gone, off, dearer or
  worse, or a shorter life. Such a version starts on a Market day at least 61 days later (one day is for
  sending the notices). The CHECK `program_versions_notice_check` holds 60 days, whoever writes. The admin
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
  keeps its rate, and a reward of it may stay; PR 6.3 must not give it while the plan is gone.
- **Limits** are Market config: `loyalty.maxRewardMinor` (one reward) and `loyalty.maxReturnBps` (what the
  points of a purchase may give back, also of the points buyers hold from earlier, higher rates). A free
  delivery and a month of a plan have no price, so they cost at least `loyalty.minDeliveryPoints` and
  `loyalty.minPlanMonthPoints`: a mistyped reward would stand for the 60 days of a loss. Every rate that was ever in force counts, also while the program was off, so a
  mistyped high rate keeps cheap rewards out for good: this fails safe. The cost check prices points by the reward that gives the most money
  for them; free deliveries and plan months have no fixed price and are not in it. The month's figure uses
  reporting's sales of the last 30 days and is left out when those are unknown or not for this admin.
- **The name** is `loyalty.program_names`, the highest version. It counts at once. Nothing can be published
  before there is one. The audit row has the version only.
- Publishing gives no points by itself: `loyalty.enabled` and the tax answer still decide. The rewards
  are only written down; PR 6.3 gives them.
- What this side asks memberships, reporting and identity is bound by `LoyaltyProgramModule`; until then,
  and while plans cannot be read, it answers `loyalty.unavailable`.

## An erased buyer (R22)

The deletion job calls `LOYALTY_PRIVACY_FACADE.forgetBuyer` after identity erased the account: pending
and usable points end with one EXPIRY row and the account closes for good, also when there was none, so
a late order event writes nothing. The rows stay with ids only. A shortage stays on the closed account.

## Deploy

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
