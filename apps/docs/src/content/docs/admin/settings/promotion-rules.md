---
title: Promotion rules
description: Turn promotions on for a Market, set the first-order discount and free delivery, and change the limits for discounts, rewards and coupons.
reviewed: 2026-12-27
covers:
  - admin:/settings/promotions
offByDefault:
  switch: The first-order discount and free delivery that Mondapac pays for
  where: promotions.gstRulingConfirmed in config/markets/AU.json
  before:
    - The tax adviser has confirmed how GST works on a discount that Mondapac pays for
    - The amounts on this page and the monthly budget were checked by the owner
sources:
  - apps/admin/messages/en.json#promotionsSettings
  - apps/admin/messages/en.json#limits
  - apps/admin/src/promotions-settings/promotions-settings-panel.tsx
  - apps/admin/src/promotions-settings/promotion-rules.tsx
  - apps/admin/src/limits/use-limits.tsx
  - apps/api/src/modules/promotions/domain/promotion-limits.ts
  - apps/api/src/platform/dated-limits/limit.ts
---

This page holds the rules that all promotions of a Market follow: whether discounts reach carts at all, the discount on a first order, free delivery, and the most that discounts, rewards and coupons may give.

- <i class="i-layout"></i> **Where:** in the menu of the admin panel, open **Settings**, then **Promotion rules**.
- <i class="i-users"></i> **Who can use it:** admins whose role can see the promotion rules, see [Who can do what](#who-can-do-what).

## Turn promotions on or off

**Promotions** is the main switch of the Market. While it is off, no cart gets a discount, but every promotion is kept. Change the switch, select **Save** and enter your two-step code.

The first-order discount and free delivery appear on the page only while the switch is on. The limits are always there.

## Set the first-order discount

New customers get this discount once, on their first order. Repeat delivery addresses and cards are checked.

1. Turn on **First-order discount**.
2. Choose a percentage or a fixed amount, and the **Minimum spend**. For a percentage you can also set the **Largest discount**.
3. Set the **Monthly budget**: what Mondapac spends on this discount each month. With 0 it pays nothing. A big budget asks for your two-step code.
4. Select **Save**. The change counts for orders placed after it.

## Set free delivery

Buyers who spend enough get free delivery, and Mondapac pays for it. There is no monthly limit on it.

- **How it is earned:** **Whole order** counts everything in the cart. **Per seller** counts the items of each seller on their own.
- **Default amount:** what a buyer has to spend, after discounts.
- **Manage areas** or **Manage sellers** opens the list where an area or a seller gets an amount of its own.

Turning it on, changing how it is earned and lowering an amount ask for your two-step code.

## Change a limit

The table **Limits for discounts, rewards and coupons** is not part of **Save**. Each limit changes on its own.

1. Select **Change** in the row.
2. Write the new value. The window says from when it will count.
3. Write the reason. Other admins see it in the history.
4. Select **Change now**, **Schedule change** or **Ask for approval**, and enter your two-step code. The code works for this one change only.

### Discounts

| Setting | First value in Australia | Lowest and highest | When a change starts |
| --- | --- | --- | --- |
| **Highest discount on one item** | 80% | 10% to 90% | Higher: after 72 hours. Lower: at once |
| **Highest discount a seller can set** | 70% | 5% to 90% | Higher: after 72 hours. Lower: at once |
| **Seller discount allowed without approval** | 50% | 5% to 90% | Higher: after 72 hours. Lower: at once |
| **Days a seller counts as new** | 30 days | 7 to 365 days | Lower: after 72 hours. Higher: at once |

### Referral rewards

| Setting | First value in Australia | Lowest and highest | When a change starts |
| --- | --- | --- | --- |
| **Highest referral reward per buyer** | $20 | $1 to $100 | Higher: after 72 hours. Lower: at once |
| **Most friends one buyer is rewarded for** | 10 | 1 to 100 | Higher: after 72 hours. Lower: at once |
| **Longest time for a friend's first order** | 30 days | 1 to 90 days | Higher: after 72 hours. Lower: at once |
| **Card fee estimate, percentage** | 1.65% | 0% to 10% | Lower: after 72 hours. Higher: at once |
| **Card fee estimate, fixed amount** | $0.30 | $0 to $5 | Lower: after 72 hours. Higher: at once |

### Cashback

| Setting | First value in Australia | Lowest and highest | When a change starts |
| --- | --- | --- | --- |
| **Highest cashback rate** | 10% | 1% to 30% | Higher: after 72 hours. Lower: at once |
| **Highest cashback on one order** | $50 | $1 to $200 | Higher: after 72 hours. Lower: at once |
| **Lowest cashback rate a seller can offer** | 1% | 0% to 10% | At once |

### Coupons

| Setting | First value in Australia | Lowest and highest | When a change starts |
| --- | --- | --- | --- |
| **Apology coupon value per order** | $20 | $0 to $100 | Higher: 72 hours after a second admin approves it. Lower: at once |
| **Coupon value one admin can give a month** | $200 | $0 to $1,000 | Higher: 72 hours after a second admin approves it. Lower: at once |
| **Gift coupon value per customer a month** | $20 | $0 to $100 | Higher: 72 hours after a second admin approves it. Lower: at once |

### Before you change one

- A lower limit also counts for what is running. In the cart, a seller's higher discount is lowered to it. Cashback and referral rewards are lowered to it when they are given.
- A lower **Seller discount allowed without approval** also lowers running discounts at once, when no admin has approved them. A seller's 45% sale becomes 30% if you choose 30%. Nobody gets a message about it, so tell the sellers first.
- You can only set **Seller discount allowed without approval** below **Highest discount a seller can set**, so the highest discounts are always checked.
- **Highest cashback on one order:** Mondapac's cashback stops when an order has this much cashback. A seller's own cashback can still be added, up to the same limit for each order of that seller.
- **Longest time for a friend's first order** is only the most you can set in the referral program. The program that is running keeps its own number.
- **Card fee estimate** changes no price and no payment. It is used to estimate what a referral costs Mondapac.
- With 0 in one of the three coupon limits, a second admin has to approve every such coupon.
- **Gift coupon value per customer a month** and **Coupon value one admin can give a month** also hold for codes and for offers to a customer group you made by hand, when Mondapac pays. A new one that can give one buyer more waits until a second admin approves it. The first limit counts for each promotion, and the second for all that one admin made in the month.

## Approve a change

A higher coupon limit needs a second Platform Administrator, because an admin gives these coupons alone.

1. The row shows **Needs a second admin**. The admin who asked tells another Platform Administrator, because the platform sends no message about it.
2. The other admin opens this page, selects **View**, checks the amount and the reason, and selects **Approve**.
3. They enter their own two-step code. The limit starts 72 hours later.

An admin counts as a second one 3 days after getting the role, and only with two-step codes switched on.

## Cancel a change that waits

Select **View** in the row, then **Cancel this change**, write a reason and enter a code. This works until one minute before the start.

A limit has one waiting change at a time. To choose another value, cancel the waiting one first. **View history** shows the latest 100 changes: who, the value before and after, and the reason.

## Who can do what

| To do this | The role needs |
| --- | --- |
| Open the page, see the limits and their history | `promotions.settings.view` |
| Use the main switch, change, approve and cancel limits | `promotions.settings.manage`, which only Platform Administrators have |
| See and change the first-order discount and free delivery | `promotions.promotion.manage` |

Nobody can change these while signed in as a seller.

## Example

Before Ramadan the support team needs more room for apology coupons. Sara selects **Change** in the row **Coupon value one admin can give a month**, writes 300 and "More apologies expected in Ramadan", and selects **Ask for approval**. Omar opens the change, checks it and approves it with his own code. 72 hours later, each admin can give coupons of up to $300 in a month without asking.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| "Buyers do not get this discount yet" | It waits for the tax adviser's answer | Prepare the settings. It starts by itself after the answer |
| "You asked for this change, so another Platform Administrator has to approve it." | Nobody approves their own request | Ask another Platform Administrator |
| "The lowest value must stay below the highest value" | The lowest cashback rate would pass the highest one, or the discount without approval would reach the highest discount of a seller | Choose another value, or cancel the waiting change |
| "Another admin changed this meanwhile." | Someone was faster | Select **Load again** and look at the row |
| "The limits and times could not be loaded." | The values could not be read. The page never shows a guess | Select **Load again** |
