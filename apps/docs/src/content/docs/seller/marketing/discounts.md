---
title: Discounts
description: Create a sale, a code, a bundle or another discount, and see what it costs you.
reviewed: 2026-12-30
covers:
  - seller:/discounts
  - seller:/discounts/new
  - seller:/discounts/[discountId]
  - seller:/discounts/[discountId]/edit
sources:
  - apps/seller/messages/en.json#discounts
  - apps/seller/src/discounts/**
offByDefault:
  switch: Promotion rules
  where: Admin panel, Settings, Promotion rules. The types Near-expiry sale, New customers, Returning customers and Gift with purchase also need their own entry under promotions in the Market file.
  before:
    - The notes on promotions in docs/design are done for each type that goes on.
---

A discount lowers the price for customers, for a time, by a rule that you choose. You pay for your own discounts: the money comes out of what you receive. In return you can sell more, empty a shelf, or bring customers back.

- <i class="i-zap"></i> **Where:** in the menu, under **Marketing**, select **Discounts**.
- <i class="i-users"></i> **Who can use it:** members of your team whose role lets them see discounts. Creating and pausing one needs a role that can manage them.

![The Discounts page. A row for each discount with its type, status, dates, uses and how much of its budget is used](../../../../assets/seller/discounts.webp)

## Choose the right type

| Your goal                                                          | Type                    | Example                                                         |
| ------------------------------------------------------------------ | ----------------------- | --------------------------------------------------------------- |
| <i class="i-tag"></i> Lower the price of chosen products           | **Sale**                | 15% off all honey                                               |
| <i class="i-zap"></i> Sell a limited number fast                   | **Flash sale**          | 30% off the first 50 trays of baklava, today only               |
| <i class="i-calendar"></i> Sell units close to their date          | **Near-expiry sale**    | 40% off yoghurt with a use-by date of Friday                    |
| <i class="i-plus"></i> Sell more units at once                     | **Buy X get Y**         | Buy 2, get 1 free                                               |
| <i class="i-receipt"></i> One price for a set                      | **Multi-buy**           | 3 for $10                                                       |
| <i class="i-package"></i> Sell products together                   | **Bundle**              | Rice, saffron and barberries: $5 off when bought together       |
| <i class="i-clipboard"></i> Get bigger orders                      | **Cart discount**       | $10 off when customers spend $80 in your store                  |
| <i class="i-key"></i> Reward people who have a code                | **Discount code**       | `WELCOME10` for 10% off                                         |
| <i class="i-star"></i> Give something extra                        | **Gift with purchase**  | A free pack of dates with $60 of shopping                       |
| <i class="i-user"></i> Win a first order                           | **New customers**       | 10% off the first order from your store                         |
| <i class="i-clock"></i> Bring customers back                       | **Returning customers** | 10% off for people who have not ordered for a while             |
| <i class="i-users"></i> Reward your followers                      | **Store followers**     | 5% off for customers who follow your store                      |

Mondapac switches the types on one by one. If a type says that it is not switched on yet, choose another.

## Create a discount

1. Select **New discount** and choose the type. You cannot change the type later.
2. Type a **Name** for you and your team, for example "Ramadan dates". Customers see the discount, not this name. The name of a **Store followers** discount is different: customers read it beside the **Follow** button of your store.
3. Fill in the discount, for example 15 percent, and choose the products. **Sale**, **Flash sale**, **Near-expiry sale**, **Buy X get Y** and **Multi-buy** need at least one product, and a **Bundle** needs at least two. For the other types you can leave the products empty: then the discount covers all your products.
4. Set the **Limits**. A **Total budget** is the most the discount may cost you. The discount stops by itself when the budget is used up.
5. Set the **Schedule**. A **Flash sale** and a **Near-expiry sale** need an end. You can limit the other types to certain days or hours, for example every Tuesday.
6. Decide on **Combine with other discounts**. When it is off, a customer gets either this discount or the others, whichever is better for them.
7. Under **You receive**, type a price and select **Show what I receive**. Check that you still earn enough.
8. Read the **Summary** in plain words, then select **Create discount**.

![The form of a new discount. The name, the percentage and the products on the left, and the summary in plain words on the right](../../../../assets/seller/discount-new.webp)

:::caution[Check two things before you create it]
If the form lets you leave the products empty and you do, the discount covers **everything you sell**. If you set no **Total budget**, there is no limit on what it can cost you.
:::

If the button says **Send for approval**, Mondapac checks the discount first. This happens when your store is new and when a discount is very high.

## What the status means

| Status                                                       | What it means                                                                    |
| ------------------------------------------------------------ | -------------------------------------------------------------------------------- |
| <i class="i-check"></i> **Active**                           | Customers get it now                                                             |
| <i class="i-calendar"></i> **Scheduled**                     | It starts at the time you set                                                    |
| <i class="i-clock"></i> **Waiting for approval**             | Mondapac is checking it. Customers do not get it yet                             |
| <i class="i-ban"></i> **Paused**                             | New carts do not get it. **by Mondapac** means that only Mondapac can resume it  |
| <i class="i-wallet"></i> **Budget used up**                  | It stopped by itself. Raise the budget to start it again                         |
| <i class="i-ban"></i> **Not approved**              | Read the reason on its page, then duplicate it, change it and send it again      |
| <i class="i-flag"></i> **Ended**                             | Its time is over                                                                 |

## Pause, resume or copy a discount

Open the **⋯** menu of the discount:

- <i class="i-ban"></i> **Pause…** stops it for new carts. Orders already placed keep it.
- <i class="i-check"></i> **Resume…** starts it again, within its dates and budget.
- <i class="i-copy"></i> **Duplicate** opens a new form with the same rule. This is the quickest way to repeat last year's sale.

To pause several at once, tick them, open **Bulk action** and select **Pause…**. Changes to a discount apply to new orders only.

## Example: buy 2, get 1 free

Hana sells soap for $6.00 and wants customers to try more scents.

1. She creates a **Buy X get Y** discount: buy 2, get 1, 100 percent off.
2. She chooses the 8 soaps and sets a total budget of $300.
3. She tries a sale of 3 soaps. The customer pays $12.00 instead of $18.00. At a commission of 10% she receives about $10.80.
4. Three soaps cost her $4.50, so she still earns $6.30. She creates the discount.
5. Ten days later the budget is used up. The discount stops by itself, and Hana looks at **Usage** to see how many orders it brought.

## If something goes wrong

| You see                                                    | Why                                                        | What to do                                                                       |
| ---------------------------------------------------------- | ---------------------------------------------------------- | -------------------------------------------------------------------------------- |
| "Discounts are not available yet"                          | Discounts are switched off in your market                  | Wait. The page works when they are on                                            |
| "You already have … active discounts"                      | Your market allows a limited number at once                | Pause one that you no longer need                                                |
| "This sale does not get the discount."                     | The test sale is below the minimum spend or has too few units | Change the test, or lower the minimum                                          |
| "Buyers read this text, so it can't mention a certification, a religious standard or a diet." | Customers read discount codes and the name of a **Store followers** discount, and only a checked certificate may make such a claim | Choose another text, for example "Welcome gift" or `WELCOME10`. Your certificates show on your store page |
| Customers do not get the discount                          | It is not **Active**, or the cart does not meet its limits | Open the discount and compare its rule, products and hours with the cart         |
| "If you save, buyers stop getting this discount until it is approved." | Your change needs a check                      | Save only if you can wait, or duplicate the discount and change the copy         |
