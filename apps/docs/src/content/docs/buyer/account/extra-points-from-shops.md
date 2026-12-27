---
title: Extra points from shops
description: Some shops give you more points on their products.
reviewed: 2026-12-26
sources:
  - apps/web/messages/en.json#account.points.earn-product-extra
  - apps/web/messages/en.json#account.points.earn-cart-extra
  - apps/web/src/account/rewards/earn-points.tsx
offByDefault:
  switch: Extra points from shops
  where: loyalty.shopPoints.enabled in config/markets/AU.json, with the Points program on; it also waits for the tax adviser's answers in the code (ShopPointsGate)
  before:
    - The tax adviser has said which document a shop gets for the charge
    - The list "Before the gate opens" in docs/modules/loyalty/notes.md is done
---

You get points when you buy, and use them for rewards. Some shops add extra points on their products.

- <i class="i-star"></i> **Where:** on the page of a product and in your cart, beside the number of points the purchase gives you.
- <i class="i-users"></i> **Who sees it:** buyers who are logged in.

For example, a product costs $20.00 and the page says "about 70 points", and under it "About 40 of them are extra from this shop."

## Good to know

- The number is about right. You get fewer points for what you pay with store credit.
- Extra points wait like your other points, until the order can no longer be returned. Then you can use them.
- If goods are refunded, the points you got for them are taken back.
- A shop can stop at any time. Orders you placed before keep their extra points.
