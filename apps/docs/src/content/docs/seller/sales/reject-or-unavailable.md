---
title: Reject an order or mark items unavailable
description: What to do when you cannot supply an order, or only a part of it.
reviewed: 2026-12-26
sources:
  - apps/seller/messages/en.json#orders.reject
  - apps/seller/messages/en.json#orders.unavailable
  - apps/seller/src/orders/order-detail.tsx
---

Sometimes you cannot supply what a customer paid for. You have two ways to deal with it. Both give money back to the customer at once, and the refund comes out of your earnings.

- <i class="i-clipboard"></i> **Where:** on the [order page](/seller/sales/order-details/), or in the **⋯** menu of a row on **Orders**. There they are called **Reject…** and **Report unavailable…**.
- <i class="i-users"></i> **Who can use it:** the owner of the store (role **Seller Owner**), because these steps move money.

## Which one do I need?

| Your situation                                        | Use                                                           | When                                        |
| ----------------------------------------------------- | ------------------------------------------------------------- | ------------------------------------------- |
| <i class="i-ban"></i> You cannot supply anything      | **Reject order**: the whole order is refunded                 | Before you accept the order                 |
| <i class="i-package"></i> Some units are missing      | **Mark unavailable**: only those units are refunded           | After you accept it, before you mark it ready |

If the order has items from other stores too, those stores are not affected.

Both ways count in the measure **Cancelled by you** on [Performance](/seller/accounting/performance/).

## Reject the whole order

1. Open the order and select **Reject order**.
2. Choose a reason: **Items are not available**, **The store is closed**, **Too many orders to prepare** or **Another reason**. The customer is told that you could not take the order.
3. Select **Reject and refund**.

Select **Keep order** if you change your mind.

The items are added back to your stock. If you do not really have them, [correct the stock](/seller/catalogue/stock/) at once, or the next customer buys them too.

:::caution[You cannot undo this]
The customer gets all the money back straight away, and the refund comes out of your earnings.
:::

## Mark some items unavailable

1. Open the order. Under **Cannot supply an item?**, select **Mark unavailable**.
2. Choose how many units of each item you cannot send.
3. Read the list of what will be refunded.
4. Select **Mark unavailable and refund**.

![The window Mark items unavailable. One unit of an item is chosen, and the text says that it will be refunded to the customer](../../../../assets/seller/order-unavailable.webp)

:::caution[You cannot undo this]
The refund goes out at once and comes out of your earnings. Count the units again before you confirm.
:::

Each unit is refunded at the price the customer paid. If nothing is left to send, the customer also gets back the rest of the delivery fee. Then pack what is left and select **Mark ready** as usual.

## Example: two packs short

A customer orders 5 packs of lamb mince at $12.00 each. You have 3.

1. You accept the order, because you can supply most of it.
2. You select **Mark unavailable**, choose 2 units, and confirm. The customer gets $24.00 back.
3. You pack 3 packs and select **Mark ready**.

Rejecting the order would have cost you the whole sale, and the customer would have had no mince at all.

:::tip[Stop it from happening again]
A missing item usually means that the stock number in the panel is too high. Correct it on [Stock](/seller/catalogue/stock/), so the next customer cannot buy what you do not have.
:::

## If something goes wrong

| You see                                                                | Why                                                        | What to do                                                                 |
| ---------------------------------------------------------------------- | ---------------------------------------------------------- | -------------------------------------------------------------------------- |
| There is no **Reject order** button                                    | The order is already accepted, or your role cannot reject  | Use **Mark unavailable**, or ask the owner of the store                    |
| There is no **Mark unavailable** button                                | The order is not accepted yet or is already ready, or your role cannot refund | Ask the owner of the store. After **Ready**, contact Mondapac support |
| "Another refund of this order is still being processed."               | The first refund has not finished                          | Reload the page in a moment                                                |
| "You have reached your refund limit for today."                        | Mondapac sets how much a store can refund in a day         | Contact Mondapac support to refund this order                              |
| "The payment provider refused the refund. Nothing was refunded."       | The refund did not go through                              | Contact Mondapac support. The customer has not been paid back yet          |
