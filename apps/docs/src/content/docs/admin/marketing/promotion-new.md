---
title: Create a promotion
description: Choose the kind of discount, fill in the form, try it on a cart and start it.
reviewed: 2026-12-30
sidebar:
  order: 2
covers:
  - admin:/promotions/new
  - admin:/promotions/[promotionId]/edit
sources:
  - apps/admin/messages/en.json#promotions.new
  - apps/admin/messages/en.json#promotions.form
  - apps/admin/messages/en.json#promotions.try
  - apps/admin/src/promotions/form/promotion-form.ts
---

On this form you make a discount of the platform: one that Mondapac pays for, alone or together with sellers. Before you save it, you can try it on a cart.

- <i class="i-tag"></i> **Where:** open **Marketing**, then **Promotions**, and select **New promotion**.
- <i class="i-users"></i> **Who can use it:** admins whose role has `promotions.promotion.manage`.

:::note[Test mode]
Until the tax adviser's answer is recorded, a promotion that Mondapac pays for runs in test mode: it is shown and counted, but no buyer gets money off. A form that asks for test mode says so. See [Adviser answers](/admin/settings/adviser-answers/).
:::

## Choose what it does

The type cannot be changed later.

| You want to | Type | What it does |
| --- | --- | --- |
| Get bigger or more orders | **Discount code** | One code that buyers type in the cart, such as WELCOME10 |
| | **Cart discount** | Money off the cart, with no code |
| | **Spend more save more** | A bigger discount as the cart grows, in up to 10 steps |
| | **Gift with purchase** | Spend a set amount at one store and get one of its products free |
| | **Unique codes** | Many different codes to hand out |
| Move chosen products | **Shared campaign** | Sellers who join share the cost with Mondapac. It is a kind of promotion, not a [campaign](/admin/marketing/campaigns/) |
| | **Flash sale** | A short sale of chosen products with a limited number of units |
| Make delivery cheaper | **Free delivery** | Free or cheaper delivery from a minimum spend |
| Reach some customers | **Customer group** | For customers who come back, who live in chosen zones, or who are in a customer group |

## Fill in the form

![The top of the form of a new discount code, with the basics and the summary](../../../../assets/admin/rest/promotion-new.webp)

1. Enter a **Name**. Buyers do not see it. The sellers you invite to a shared campaign do.
2. Set the discount: a percentage or a fixed amount. For a percentage, also set the most the discount can be.
3. Under **Who can use it**, set the **Minimum spend**, the products, the sellers and the delivery zones. Empty means everybody and everything. A code can be **Only for one customer group**.
4. Under **Limits**, set the **Total budget**, **Total uses** and **Uses per customer**. Without them, one shared code can cost much more than you planned.
5. Set the start and the end. **Only on certain days or hours** limits it further, for example to Tuesdays. The page says which time zone the times are in.
6. Read the **Summary**. It says the discount in plain words.
7. Select **Create promotion**. A budget above the amount on the form asks for a two-step code.

What happens next depends on the dates and the worth. It starts now or on its start date. If one buyer can get more of Mondapac's money than the limit, it waits for a second admin first. See [Approve a promotion](/admin/marketing/promotions/#approve-a-promotion).

## Try it on a cart

**Try a cart** stands beside the form. Nothing is saved by it.

1. Enter an item price and a quantity. Add an item outside the promotion or a delivery fee if you need one.
2. Select **Try this cart**.

You see what the buyer pays, what this promotion and others take off, and what Mondapac and the sellers pay.

## Who pays

- **Mondapac pays.** The seller is paid as if there were no discount. What Mondapac pays on an item never goes above its own commission on that item, so a buyer can get less than the percentage you set.
- **Mondapac and sellers share.** You set **Mondapac's share**. A seller pays the rest, and only after joining the campaign in the seller panel.
- **Delivery.** Mondapac pays the whole delivery discount, without the commission limit. Set a budget with care.

**Combine with other discounts** decides what happens when a cart matches several promotions. Off means that the cart gets either this one or the others, whichever is better for the buyer.

## Change it later

Open the promotion and select **Edit**. A change counts for new orders only. The type, the code and who pays never change. To get another type or code, select **Duplicate** and make a new one.

If you change the terms of a shared campaign, the sellers who joined leave it and must join again.

## Example

Mondapac wants more orders in Logan this week. Sara chooses **Free delivery**, sets a minimum spend of $60, picks the Logan zone, a total budget of $300 and an end on Sunday at midnight. She tries a cart of $64 with a delivery fee of $9. **Buyer pays** shows $64 and **Mondapac pays** shows $9. She selects **Create promotion**.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| "This code is already used. Try another." | A code belongs to one promotion | Choose another code |
| "This promotion leaves some products or sellers out, so do not call it sitewide or storewide." | The name promises more than the rules give | Change the name or the rules |
| "The discount is limited to Mondapac's commission" | The trial cart reached the commission limit | Lower the discount, or share the cost with sellers |
| "This promotion has already run, and the change gives one buyer more than the limit without a second admin." | A running promotion cannot get around the approval | Change only the budget, or make a new promotion with these terms |
| "The market allows no more active promotions." | The limit of the market is reached | Pause another one first |
