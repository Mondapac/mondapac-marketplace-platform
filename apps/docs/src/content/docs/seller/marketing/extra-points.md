---
title: Extra points
description: Give buyers more points on your products, and see what they cost you.
reviewed: 2026-12-26
covers:
  - seller:/extra-points
sources:
  - apps/seller/messages/en.json#extra-points
  - apps/seller/src/extra-points/**
offByDefault:
  switch: Extra points from shops
  where: loyalty.shopPoints.enabled in config/markets/AU.json, with the Points program on; it also waits for the tax adviser's answers in the code (ShopPointsGate)
  before:
    - The tax adviser has said which document a shop gets for the charge
    - The list "Before the gate opens" in docs/modules/loyalty/notes.md is done
---

Buyers get points from Mondapac when they buy, and use them for rewards. With extra points you add more on your own products. You pay Mondapac for the points you add.

- <i class="i-star"></i> **Where:** in the menu, under **Marketing**, select **Extra points**. You see it only while shops can give extra points.
- <i class="i-users"></i> **Who can use it:** the owner of the store, and members whose role gives access to it.

## Give extra points

1. Turn on **Give extra points**.
2. Choose how many **Extra points for each $1.00** a buyer gets.
3. Choose **All my products**, or **Chosen products** and pick up to 50.
4. Read **What it costs you**. It shows the price and an example.
5. Select **Save**.

It counts for orders placed after you save. A store has one setting: you cannot give 2 points on one product and 3 on another.

## What you pay, and when

- You pay **when the order can no longer be returned**, not when it is placed. The amount is taken from your payouts, usually the one for that order, but not always, and tax is added on top. In **Earnings** you see it as **Extra points for buyers** and **GST on extra points**.
- If you refund goods before that, you pay nothing for their points. If you refund them later, you get back what you paid for them.
- **Points that a buyer never uses are not paid back.**
- You keep the price you saved with. When Mondapac changes the price, the page shows both prices. The new one counts for you once you save again.
- Delivery earns no extra points, nor does the part a buyer pays with store credit, or what your own team buys in your shop.

## Example: 2 extra points for each dollar

The price of 100 points is $1.00. Mariam gives 2 extra points for each $1.00 on all her products. A buyer pays $80.00 for her goods and gets 160 extra points. When the order can no longer be returned, Mariam pays $1.60 for the points and $0.16 tax: $1.76 in all.

## Turn it off

Turn off **Give extra points** and select **Save**. New orders get none. Orders placed before keep their extra points, and you still pay for those.

## If something goes wrong

| You see | Why | What to do |
| --- | --- | --- |
| "Extra points are not available" | Shops cannot give them now, or your role has no access | Ask the owner of the store, or try later |
| "The price or your extra points just changed." | Mondapac changed the price, or a colleague saved, while your page was open | Select **Load again**, check the price and save |
| "Shops cannot give extra points now." | Mondapac has stopped them for all shops | Buyers get none on new orders. If you leave yours on, it starts again at your saved price. Turn it off if you do not want that |
