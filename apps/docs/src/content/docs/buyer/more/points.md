---
title: Points
description: Get points when you buy, turn them into rewards, and keep them from ending.
reviewed: 2026-12-30
sidebar:
  order: 4
offByDefault:
  switch: Points program
  where: loyalty.enabled in config/markets/AU.json
  before:
    - The tax adviser's answer on gifts and credit is recorded in the admin panel
    - The rates and the rewards of the program are published
sources:
  - apps/web/messages/en.json#account.points
  - apps/web/src/account/rewards/points.tsx
  - apps/web/src/account/rewards/redeem-dialog.tsx
  - docs/modules/loyalty/notes.md
---

You get points for what you buy, and you change them for rewards such as a coupon or a free delivery.

- <i class="i-star"></i> **Where:** in your account, open **Rewards**. A product page and your cart say about how many points a purchase gives.
- <i class="i-users"></i> **Who can use it:** you, when you are logged in.

![The Rewards page with the points, the store credit and the rewards to choose from](../../../../assets/buyer/points.webp)

## How points come

1. You pay an order. Its points show as **on the way**.
2. Some days after the delivery, when the time to send something back is over, you can use them.
3. If you get money back for a product, its points are taken back too.

Under **Earn more this month** you find extra ways, for example **Try a new store**. What you pay with store credit gives no points.

## Get a reward

1. Under **Use your points**, choose a reward and select **Get**.
2. Read what it costs and what you will have left.
3. Select **Use … points**.

The reward is in your coupons or in your account, often within half a minute. **You cannot change a reward back into points.** If it cannot be made, your points come back by themselves.

## Keep your points

Points end when you buy nothing for a long time. The page says how long they stay, and shows the last day when it comes near. To keep all of them, place and pay for one order by then.

## Example

Alex has 480 points, and a coupon of $5.00 costs 500. The page says "20 points to go". Alex buys bread, and a few days after the delivery the points are ready. Alex selects **Get**, and the coupon is on the same page.

The numbers here are an example. The page shows the real ones.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| "Points below zero" | You used points of an order that was refunded later | Nothing. New points fill it up. You never pay money for it |
| "Your points are back" | The reward could not be made | Read the reason on the page and choose another one |
| "The rewards have changed." | Mondapac changed the list while your page was open | Look at the new list |
| "You used points many times today." | There is a limit for one day | Try again tomorrow |
