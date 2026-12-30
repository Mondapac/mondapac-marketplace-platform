---
title: Pickups
description: Follow the orders that buyers collect at the store, and see which ones nobody has fetched.
reviewed: 2026-12-30
sidebar:
  order: 2
covers:
  - admin:/pickups
sources:
  - apps/admin/messages/en.json#pickups
  - apps/admin/messages/en.json#orders.actions.pickup
---

Some buyers fetch the order themselves. They show a code at the counter, and the store hands the goods over. This list shows which orders still wait.

- <i class="i-store"></i> **Where:** in the menu, under **Fulfilment**, select **Pickups**.
- <i class="i-users"></i> **Who can use it:** admins who can see orders.

![The Pickups list on the tab Waiting for collection, with the time until which the buyer can come](../../../../assets/admin/daily/pickups.webp)

## The tabs

- <i class="i-clock"></i> **Waiting for collection**: the store marked it ready. The longest waiting stands first.
- <i class="i-check"></i> **Collected**: handed over with the code.
- <i class="i-x"></i> **Not collected**: nobody came in time, so the platform cancelled it and gave the money back.
- <i class="i-list-checks"></i> **All**: every pickup.

**Collect by** is the last moment. After it, the platform cancels and refunds by itself. Nobody has to do anything.

## A buyer lost the code

1. In the row, open the <i class="i-more-horizontal"></i> menu and select **Issue a new pickup code…**.
2. Read the window, select **Issue new code** and type your two-step code.

The old code stops working. The buyer finds the new one on the page of the order. You do not see it.

:::caution[Be sure who is calling]
Whoever has the code gets the goods. The new code shows only in the account of the buyer, so do not offer another way.
:::

## Example

A buyer stands at the counter of Kedron Family Butchers, and the code does not work. The store calls you. You find the order under **Waiting for collection** and issue a new code. The buyer opens the order on the phone again and reads out the new code.

## If something goes wrong

| You see | Why | What to do |
| --- | --- | --- |
| "This part is no longer waiting for pickup, so it has no code to renew." | It was collected, cancelled or refunded | Reload the list |
| The buyer stands at the store, but the order was cancelled | The time to collect was over | The money is on its way back. The buyer has to order again |
| The order is not under **Waiting for collection** | It goes by courier, or the store has not marked it ready yet | Look on the tab **All**, or in [Orders](/admin/sales/orders/) |
