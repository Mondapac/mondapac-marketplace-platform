---
title: Delivery and pickup
description: What happens between paying and holding your order, and how to use the pickup code.
reviewed: 2027-01-01
sidebar:
  order: 1
covers:
  - web:/help/delivery
sources:
  - apps/web/messages/en.json#account.order
  - apps/web/messages/en.json#checkout
  - apps/web/src/account/order-details.tsx
---

Each store prepares its own part of your order. So one order can come in two deliveries, or one part comes to you and the other waits at the store.

- <i class="i-package"></i> **Where:** in your account, open **Orders** and select the order.
- <i class="i-users"></i> **Who can use it:** only you, when you are logged in.

## When it comes to you

1. The store accepts your order and prepares it.
2. The store marks it ready, and a courier collects it. You get an email.
3. While it is **Out for delivery**, select **Track delivery** if you see the button. It opens the page of the courier.
4. The courier hands it over. The status becomes **Delivered**.

If the courier will be late and tells us, the page of the order says so: "This delivery is running late", with the new expected time. This is off by default today: no courier sends it yet.

If nobody is at home, write **Delivery instructions** with your address, for example "leave it at the front door". For cold food somebody should be there. Put it in the fridge at once. If it arrives warm, do not eat it, and tell us: see [Refunds and problems](/buyer/after-you-buy/refunds-and-problems/).

## When you collect it

![An order for pickup with the pickup code and the address of the store](../../../../assets/buyer/pickup-code.webp)

1. Wait for the email that says your order is ready for pickup. **Do not go before.** The store may still be packing.
2. Open the order in your account. You see the address of the store and a code with 4 digits.
3. Go to the store and say the number of your order.
4. Show the code when you stand there. The store types it and gives you the order.

:::caution[Keep the code to yourself]
The code proves that you got your order. Show it only at the store, never on the phone or in a message. Mondapac never asks for it.
:::

The email and the page of the order say until when you can collect it. The email writes, for example: "Please collect it by Friday 1 January 2027 at 3:00 pm AEST". If you do not come in time, we cancel that part and you get all your money back. The code then no longer works.

## Example

Alex ordered bread for pickup on Tuesday. At 3 pm the email comes: collect it by Wednesday at 3 pm. Alex goes to the bakery the same day, opens the order on the phone and shows 4821. The bakery types the code, and the status is **Collected**.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| "This code is locked." | A wrong code was typed too many times at the store | Select **Get a new code** and show the new one. The old one stops working |
| No **Track delivery** | The courier has no page to follow, or has not collected the order yet | Look at the status on the page of the order |
| It does not arrive | It may be late | Look for a new expected time on the page of the order. If there is none, or it has passed, select **Get help with this order**, then "My order is late or didn't arrive" |
| "We can't show the pickup address right now." | The page could not read it | Reload the page in a moment |
