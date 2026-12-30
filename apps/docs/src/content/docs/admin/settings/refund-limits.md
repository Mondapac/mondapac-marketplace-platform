---
title: Seller refund limits
description: Set how many refunds, and how much money, a seller may give back in 24 hours.
reviewed: 2026-12-30
covers:
  - admin:/settings/refund-limits
sources:
  - apps/admin/messages/en.json#refund-limits
  - apps/admin/src/refund-limits/**
---

When a seller marks an item as unavailable, the buyer gets the money for it back. This limit stops a mistake, or a stolen account, from sending back a lot of money.

- <i class="i-wallet"></i> **Where:** open **Settings**, then **Seller refund limits** under **Money**.
- <i class="i-users"></i> **Who can use it:** to see it, the role needs `ordering.refund-limits.view`. To change it, it needs `ordering.refund-limits.manage` and a two-step code.

![The default refund limit of the Market](../../../../assets/admin/rest/refund-limits.webp)

## Set the default

1. Select **Set default limit** or **Edit default limit**.
2. Enter the most refunds and the most money in any 24 hours.
3. Select **Save**.

It counts for every seller without a limit of its own, from the next refund. **Without a default, no seller can refund by marking an item unavailable.** Above the limit the refund is refused, and the seller has to contact support.

## Give one seller its own limit

1. Open the seller and find the card **Refund limit**.
2. Select **Set own limit** and enter the two numbers.

**Remove own limit** brings the default back.

## Example

A large grocery shop has a broken fridge and must cancel the milk in 60 orders. After a while its refunds are refused. Tom checks with the shop on the phone, opens its page and gives it a higher limit of its own. The next day he removes it again.
