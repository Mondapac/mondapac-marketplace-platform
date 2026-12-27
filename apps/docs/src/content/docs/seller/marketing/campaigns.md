---
title: Campaigns
description: Join a campaign of Mondapac, where Mondapac can pay a part of the discount.
reviewed: 2026-12-26
covers:
  - seller:/campaigns
  - seller:/campaigns/[campaignId]
sources:
  - apps/seller/messages/en.json#campaigns
  - apps/seller/src/campaigns/**
offByDefault:
  switch: Promotion rules
  where: Admin panel, Settings, Promotion rules
  before:
    - Discounts that the platform pays for also wait for the tax adviser's answer (Admin panel, Settings, Adviser answers). Until then they run as a test only.
---

A campaign is a discount that Mondapac runs with many stores at once, for example for Ramadan. You decide if your store takes part. In many campaigns you share the cost: you pay a part of the discount and Mondapac pays the rest.

- <i class="i-flag"></i> **Where:** in the menu, under **Marketing**, select **Campaigns**.
- <i class="i-users"></i> **Who can use it:** members of your team whose role lets them see discounts. Joining and leaving needs a role that can manage them.

![The Campaigns page. One campaign that the store has joined, with the part that the store and Mondapac pay, and one that is open to join](../../../../assets/seller/campaigns.webp)

## Read the terms first

- <i class="i-wallet"></i> **You pay** and **Mondapac pays:** the most that each side pays. Your part comes out of what you receive.
- <i class="i-package"></i> **Your products:** which of your products are in the campaign.
- <i class="i-calendar"></i> **Starts**, **Ends** and **Runs only on:** when customers get the discount.
- <i class="i-tag"></i> **Cart discounts and codes:** if customers can use other discounts on top.

If a product also has your own sale, the customer gets the bigger of the two, not both.

## Join a campaign

1. Under **Open to join**, select **See terms and join**.
2. Read the terms. Under **You receive**, choose one of your products and select **Show what I receive**.
3. Select **Join campaign…**, read the summary and select **Join campaign**.

:::caution[You can leave only until it starts]
Before the campaign starts, you can select **Leave campaign…** and join again later. After it starts you cannot leave it yourself.
:::

If Mondapac changes the terms in a way that can cost you more, your store is taken out. Read the new terms and join again if you agree.

## Example: a shared Eid campaign

The campaign "Eid sweets" gives 20% off: the store pays 12% and Mondapac pays 8%. Nadia sells a box of sweets for $30.00. The customer pays $24.00. Nadia's part of the discount is $3.60, and Mondapac's is $2.40. The page shows what Nadia receives after the commission, with and without the campaign. She sees that she still earns on each box, and joins.

## GST on a shared discount

Under the tax rule we follow now, only your part of the discount lowers the GST of your sale. The part that Mondapac pays still counts as part of your sale, before commission. If GST applies to your sale, it is worked out on the price less your part. For the box above that is $30.00 less $3.60: $26.40, with $2.40 of GST in it. If the rule changes, new orders follow the new one, and orders you already have keep their GST.

## If something goes wrong

| You see                                                  | Why                                                       | What to do                                                       |
| -------------------------------------------------------- | --------------------------------------------------------- | ---------------------------------------------------------------- |
| "No campaigns right now"                                 | No campaign is open for your store                        | Look again later                                                 |
| "You do not sell any of the products in this campaign now." | The campaign is about other goods                      | You can join. Products are included when you start to sell them  |
| "Your store has been out of this campaign since …"       | You left it, or Mondapac changed the terms                | Read the terms and join again if you agree                       |
| "This campaign is a test."                               | Mondapac is trying it out                                 | You can join, but customers do not get the discount yet          |
| Customers do not see the discount on the product page    | Its size depends on the whole order                       | Nothing is wrong. Customers see it in the cart                   |
