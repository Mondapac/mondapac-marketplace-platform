---
title: Packing slips
description: Print what to pack for one order or for many.
reviewed: 2026-12-26
covers:
  - seller:/orders/[sellerOrderId]/packing-slip
  - seller:/orders/packing-slips
sources:
  - apps/seller/messages/en.json#orders.slip
  - apps/seller/messages/en.json#orders.bulk
  - apps/seller/src/orders/packing-slip.tsx
---

A packing slip is a sheet that says what to put in the box. Print it for the person who packs, tick the items off, and put it in or on the box.

- <i class="i-receipt"></i> **Where:** on the page of an order, or from the list on **Orders**.
- <i class="i-users"></i> **Who can use it:** members of your team whose role lets them see orders.

![A packing slip with the order number, the code and first name of the customer, and the items to pack](../../../../assets/seller/packing-slip.webp)

A slip shows the order number, when it was paid, the customer's code and first name, and the items to pack. Units you marked unavailable are not on it.

## Print one slip

1. Open the order and select **Print packing slip**. The slip opens in a new tab.
2. Select **Print**.

## Print many slips

1. On **Orders**, select the tab **Preparing**.
2. Tick the orders you want, up to 50 at a time.
3. Open **Bulk action** and select **Print packing slips**. One page opens with a slip for each order.
4. Select **Print**. Each slip starts on its own sheet.

Orders that were already sent or refunded in full are left out, and the page tells you how many.

## Example: the morning round

A butcher has 18 orders to prepare. The owner opens **Preparing**, ticks all 18, prints the slips and lays them on the bench, the oldest order first. Each slip shows when the order was paid. Each packer takes the next sheet, so nobody packs the same order twice.

## If something goes wrong

| You see                                                | Why                                         | What to do                                                    |
| ------------------------------------------------------ | ------------------------------------------- | ------------------------------------------------------------- |
| "No packing slips to print"                            | No order was ticked                         | Go back to **Orders** and tick the orders you want            |
| "This order was sent or refunded in full"              | Nothing is left to pack                     | Nothing. The order needs no slip                              |
| "The customer's code is not ready yet."                | The order is only seconds old               | Reload the slip in a minute, then print it                    |
| "1 order could not be read just now."                  | Mondapac could not be reached for one order | Reload the page before you print                              |
