---
title: Pickup and the counter screen
description: Hand an order to a customer with their code, and hear new orders at your counter.
reviewed: 2026-12-26
covers:
  - seller:/counter
sources:
  - apps/seller/messages/en.json#counter
  - apps/seller/messages/en.json#orders.pickup
  - apps/seller/src/counter/counter-screen.tsx
---

This page is about work at your counter: customers who collect their order, and a tablet that shows and rings for new orders.

- <i class="i-map-pin"></i> **Where:** the pickup code is typed on the [order page](/seller/sales/order-details/). To open the counter screen, select **Counter screen** at the top of **Orders**.
- <i class="i-users"></i> **Who can use it:** members whose role lets them handle orders. The role **Order Fulfilment** is made for this.

## Hand over an order

The customer gets a 4-digit pickup code when the order is ready. The code proves that the person in front of you is the right one.

1. Ask the customer for the code, and find the order.
2. On the order page, go to **Hand over to the customer** and type the 4 digits. From the list on **Orders**, open the **⋯** menu of the row and select **Hand over…**.
3. Select **Confirm pickup**.
4. Give the order to the customer only after the code is accepted.

:::caution[No code, no order]
Do not hand over an order without its code, even if the person knows the name on it. After the code is accepted you cannot undo it: the order counts as delivered.
:::

The order page also shows the time until which the customer can collect. After that time Mondapac cancels the order and refunds the customer in full. The refund comes out of your earnings, and the items go back to your stock.

## Set up the counter screen

The counter screen fills a whole tablet or monitor. It shows new orders in large type and rings until somebody answers them.

![The counter screen with four new orders in large type. Each card shows the time left, the items, and the buttons Reject and Accept](../../../../assets/seller/counter.webp)

1. Create a separate team member for the tablet, with the role **Order Fulfilment**. That role can accept orders but does not see your earnings. Use an email address that only you can read, not the one you sign in with, and do not open that mailbox on the tablet. See [Team and roles](/seller/settings/team/).
2. Sign in on the tablet as that member and tick **Keep me signed in on this device**.
3. Open **Orders** and select **Counter screen**. The same button is under **Settings**, **Order alerts**.
4. Select **Start**. The screen does not ring before you do this.
5. Keep the tablet plugged in, turn its volume up, and set its screen to stay on.

Do not leave the tablet where customers can use it. If it goes missing, the owner of the store can sign it out on the **Members** page.

## Answer at the counter

- <i class="i-check"></i> **Accept** takes the order. The next waiting order moves up.
- <i class="i-ban"></i> **Reject…** asks for a reason first. Only the owner can reject, so a tablet with the role **Order Fulfilment** shows "To reject an order, ask the Seller Owner."
- <i class="i-volume"></i> **Sound on** and **Volume** are at the top. They change this device only.

If your store's orders are accepted automatically, the screen rings when an order arrives and you find it under **Orders**.

## Example: a pickup at noon

Lena marks an order ready at 11:40. At 12:10 the customer says "4 8 2 1". Lena opens the order, types 4821 and selects **Confirm pickup**. The page says "Handed over to the customer", and she gives them the bag.

## If something goes wrong

| You see                                                    | Why                                                         | What to do                                                                                           |
| ---------------------------------------------------------- | ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| "That code is not right."                                  | A digit is wrong, or it is the code of another order        | Read the code again with the customer and check the order number                                      |
| "Too many wrong codes. This order is locked."              | The code was typed wrong too many times                     | Ask the customer to get a new code from their order, then reload the page                             |
| "The browser blocked the sound."                           | The browser does not let the page ring                      | Select **Turn on sound**                                                                             |
| "This screen isn't ringing"                                | The connection is lost, or you were signed out              | Check the internet connection, then select **Try again** or **Sign in**                              |
| "This device may turn its screen off."                     | The tablet saves power                                      | Plug it in, turn off power saving, and set the screen to stay on                                     |
| "The counter screen is off"                                | Mondapac has turned it off for now                          | Keep **Orders** open. New orders still ring in the rest of the panel                                 |
