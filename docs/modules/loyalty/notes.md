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
  before `published_at` (CHECK); PR 6.2 takes both times from the Clock, never from a request. No version is published by a migration; PR 6.2 adds the page for it.
- The database holds the sums at commit (deferred triggers): an entry goes on from the one before it,
  the account equals its last entry, a part equals its own entries. No row is deleted by anyone, and
  versions, decisions and entries never change.
- The name of the points is not in this module and not in the code. PR 6.2 adds the one admin setting
  every page reads it from.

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

## An erased buyer (R22)

The deletion job calls `LOYALTY_PRIVACY_FACADE.forgetBuyer` after identity erased the account: pending
and usable points end with one EXPIRY row and the account closes for good, also when there was none, so
a late order event writes nothing. The rows stay with ids only. A shortage stays on the closed account.

## Deploy

Migration first, then API and worker together. The purchase events reach loyalty from the first start:
with the program off each paid order leaves one PROGRAM_OFF decision. Turn `loyalty.enabled` on only when
every API and worker node runs this version and rates are published (PR 6.2). Rolling back the code is safe: the
older worker knows no loyalty subscription, so deliveries that still wait are marked dead, with an alert,
and after the next deploy the sweep makes up for up to 14 days; `down.sql` loses every
point, so never use it after points were given.
