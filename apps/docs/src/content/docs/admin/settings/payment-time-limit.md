---
title: Set how long a customer has to pay
description: Change the payment time limit of card orders, and know what happens to an order that is not paid in time.
reviewed: 2026-12-26
covers:
  - admin:/settings/payment-window
sources:
  - apps/admin/messages/en.json#payment-window
---

When a customer places an order, it waits for the card payment. Most payments are done in seconds. Some take longer, for example when the bank asks the customer to confirm the payment in its app. The payment time limit says how long the order waits. It is **30 minutes** until you change it.

- <i class="i-clock"></i> **Where:** in the menu of the admin panel, open **Settings**, then **Payment time limit** under **Orders**.
- <i class="i-users"></i> **Who can use it:** admins whose role includes the permission for it. At first only Platform Administrator has it. Admins who only have the right to look see the limit, but cannot change it.

## Change the limit

1. Write the new number under **Minutes to pay**, from 10 to 60.
2. Write why you change it. Other admins see your reason on this page.
3. Select **Save changes**.
4. Type the code from your authenticator app. The code is for this change only.

The new limit counts at once, for orders placed after you save. An order that was already placed keeps the limit it had.

## What happens to an unpaid order

- **The goods are kept for a shorter time.** The page shows how long, 15 minutes for Australia. This setting does not change that. After it, other customers can buy the goods.
- **A late payment can still go through,** but only while the goods are in stock. If they are gone, the customer is not charged and the order is cancelled.
- **An order that stays unpaid is cancelled** by the platform about an hour after its limit.

A longer limit helps customers with a slow bank check. It does not keep the goods for them any longer, so a very long limit brings more orders that are cancelled in the end.

## If something goes wrong

- **"Another admin changed this setting first":** select **Reload latest**, look at the new limit, and change it again if you still want to.
- **The setting could not be loaded:** customers cannot place an order while the platform cannot read the limit. They are asked to try again. Tell the technical team if it lasts.
