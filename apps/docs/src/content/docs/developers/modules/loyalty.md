---
title: loyalty
description: Points for orders, rewards for points, and extra points that stores pay for.
reviewed: 2026-12-30
covers:
  - module:loyalty
sources:
  - apps/api/src/modules/loyalty/domain/ledger.ts
  - apps/api/src/modules/loyalty/domain/points-life.ts
  - apps/api/src/modules/loyalty/contracts/permissions.ts
offByDefault:
  switch: Points program
  where: loyalty.enabled in config/markets/AU.json
  before:
    - The tax adviser has answered the question about points
    - The program has published rates
---

`loyalty` gives points for what a buyer bought and turns them into rewards. Points are not money, but they are a debt of Mondapac, so they are kept with the same care.

## Main ideas

- <i class="i-file"></i> **Program version.** The rates, with a start date. An order takes the version that was in force when it was paid.
- <i class="i-star"></i> **Points of an order.** First waiting, then final. They become final when the order can no longer come back.
- <i class="i-list-checks"></i> **Entry.** Every change of a buyer's points is a row that stays.
- <i class="i-receipt"></i> **Redemption.** Points turned into a reward. The points go first, then the reward is made.
- <i class="i-store"></i> **Store points.** Extra points on a store's own goods, which the store pays for. They have a switch of their own.

## What talks to it

- The [buyer's account](/api/reference/loyalty/site/), the [admin panel](/api/reference/loyalty/admin/) under **Points program**, and the [seller panel](/api/reference/loyalty/seller/) for extra points.
- It hears paid orders and refunds from `ordering`, and disputes from `commission-payouts`.
- The reward itself is a coupon of `promotions`, credit in `wallet` or time on a plan of `memberships`.

## Work in the background

Jobs make points final, finish redemptions that were interrupted, and end points that nobody used. A buyer gets reminders before points end.

## Example

The program gives 1 point for each dollar. An order of $80.00 brings 80 points that wait. One item for $30.00 is refunded, so 30 are taken back. After the waiting time 50 are final. The buyer turns 50 points into a coupon. If the program now changes to 2 points for a dollar, this order still has 50.

## When you change it

- A worse program for the buyer needs a notice first. The law rules say how long.
- Never change points without an entry. The database compares them at the end of the transaction.
- Two redemptions at once must not spend the same points. The buyer's row is the lock.

## If something goes wrong

| You see | Look at |
| --- | --- |
| A buyer has no points | The program is off by default, or the order was paid before it began |
| Points are "waiting" for long | The order is not delivered, or a dispute is open |
