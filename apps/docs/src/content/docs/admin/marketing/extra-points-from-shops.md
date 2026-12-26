---
title: Extra points from shops
description: Set what shops pay for the extra points they give buyers.
reviewed: 2026-12-26
sources:
  - apps/admin/messages/en.json#points-program.shop-price
  - apps/admin/src/points-program/shop-price-card.tsx
  - apps/api/src/modules/loyalty/domain/shop-points.ts
offByDefault:
  switch: Extra points from shops
  where: loyalty.shopPoints.enabled in config/markets/AU.json, with the Points program on; it also waits for the tax adviser's answers in the code (ShopPointsGate)
  before:
    - The tax adviser has said which document a shop gets for the charge
    - The list "Before the gate opens" in docs/modules/loyalty/notes.md is done
---

A shop can give buyers extra points on its own products and pays Mondapac for them. You set the price. The shop does the rest on its own page, [Extra points](/seller/marketing/extra-points/).

- <i class="i-layout"></i> **Where:** open **Marketing**, then **Points program**. The card is called **Extra points from shops**.
- <i class="i-users"></i> **Who can use it:** everybody who may see the points program sees the price. Only an admin who may publish the program can change it.

## Change the price

1. Select **Change the price**.
2. Enter the price of 100 points, without tax. The dialog says the highest price you can set.
3. Select **Save price** and enter your two-step code.

The new price is for shops that save their extra points from now on. A shop that already gives them keeps the price it agreed to, until it saves again. The change is recorded.

## Compare it with what the points are worth

The card shows **100 points give a buyer up to**: the most money a reward gives for 100 points. When that is more than the price, Mondapac pays the difference on every point, and the card warns you.

For example, a reward gives $5 for 500 points, so 100 points are worth $1.00. A shop pays $0.80 for them. Mondapac pays $0.20 for each 100 points.

## When the shop pays

The shop pays when the order can no longer be returned. The amount and the tax on top are two lines in the ledger of the shop, **Extra points for buyers** and **Tax on extra points**. A later refund gives back the share of the refunded goods. Points that a buyer never uses are not paid back.
