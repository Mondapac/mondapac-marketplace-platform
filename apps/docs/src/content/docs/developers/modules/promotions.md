---
title: promotions
description: Discounts, coupons, free delivery, cashback and inviting friends.
reviewed: 2026-12-30
covers:
  - module:promotions
sources:
  - apps/api/src/modules/promotions/domain/calculation/engine.ts
  - apps/api/src/modules/promotions/contracts/promotions.facade.ts
  - apps/api/src/modules/promotions/contracts/permissions.ts
---

`promotions` decides how much less a buyer pays, and who pays for it: the store, Mondapac, or both. It starts from the price that `pricing` gives.

## Main ideas

- <i class="i-tag"></i> **Promotion.** A rule with a target, a reward, a time and limits. It waits for approval, is active, paused or rejected. Scheduled, ended and "budget used up" are worked out from its dates and its use.
- <i class="i-wallet"></i> **Funding.** Seller, platform or shared. It decides from whose money the discount comes.
- <i class="i-receipt"></i> **Coupon.** A code to type, or a gift that is already in one buyer's account. We keep only a keyed hash of a code.
- <i class="i-check"></i> **Redemption.** What one order took. It is reserved when the order is placed, confirmed when it is paid, and released when it is cancelled.
- <i class="i-users"></i> **Referral.** A buyer invites a friend, and both get something after the first order.

## How a discount is worked out

Four layers, in this order, each on the result of the one before:

1. The item, such as 20% off this honey.
2. The cart of one store, such as $5 off from $50.
3. The whole cart, such as a code of Mondapac.
4. The delivery.

A discount on a whole cart is divided over the lines, to the last cent. So a refund of one line knows its part. The calculation is a pure function without a clock or a database. That makes it easy to test.

## What talks to it

- The [admin panel](/api/reference/promotions/admin-promotions/), the [seller panel](/api/reference/promotions/seller/) and the [site](/api/reference/promotions/site/).
- `cart` and `ordering` ask for the result. `marketing` puts promotions into a campaign.

## Example

A cart has cheese for $30.00 and tea for $10.00, and the code gives $5.00 off. The cheese carries $3.75 and the tea $1.25. The buyer returns the tea and gets $8.75 back, not $10.00.

## When you change it

- Write the numbers of the case first, as a test, then the code.
- Limits are counted when the order is placed, not when the page is shown.
- Never say how close a limit is to its end in a public answer.
- Buyers read a seller's discount codes, and the name of one type, the store follower gift. `NAMED_TO_BUYERS` in `domain/promotion.ts` lists the types whose name is checked for certification claims when a seller saves. If you show buyers another name, add its type there.
- A new kind of promotion needs its place in the four layers. Agree on it before you build.

## If something goes wrong

| You see | Look at |
| --- | --- |
| No discount at all | **Settings › Promotion rules**: the switch of the Market. In a new database it is off |
| A code is refused | Its time, its limits, or the buyer is not in its group |
| A promotion waits | It is above a limit and needs a second admin |
