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

## An erased buyer (R22)

The deletion job calls `LOYALTY_PRIVACY_FACADE.forgetBuyer` after identity erased the account: pending
and usable points end with one EXPIRY row and the account closes for good, also when there was none, so
a late order event writes nothing. The rows stay with ids only. A shortage stays on the closed account.

## Deploy

Migration first, then API and worker together. Rolling back the code is safe; `down.sql` loses every
point, so never use it after points were given.
