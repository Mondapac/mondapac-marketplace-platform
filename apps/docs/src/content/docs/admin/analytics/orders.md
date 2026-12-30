---
title: Orders
description: See how many orders were paid, shipped on time, cancelled and refunded in a period, and where they go.
reviewed: 2026-12-30
covers:
  - admin:/analytics/orders
sources:
  - apps/admin/messages/en.json#analytics.orders
  - apps/admin/messages/en.json#dashboard.kpis.status
  - apps/admin/messages/en.json#dashboard.kpis.by-state
  - apps/admin/src/analytics/orders.tsx
---

The **Orders** page under **Analytics** shows whether orders reach the customers in time, and how many are lost on the way.

- <i class="i-chart"></i> **Where:** in the menu of the admin panel, open **Analytics**, then **Orders**.
- <i class="i-users"></i> **Who can use it:** admins who may see orders.

![Order analytics: orders paid, shipped on time, cancelled and refunded, orders by status and by state](../../../../assets/admin/rest/analytics-orders.webp)

## The cards

| Card | What it shows |
| --- | --- |
| **Seller orders paid** | Orders paid in the period, also those cancelled later |
| **Shipped on time** | Of the orders shipped in the period, how many left by the delivery promise. An order that is late and still not shipped is not in it yet |
| **Cancelled** | Cancellations made in the period, for the orders paid in it. Less is better |
| **Refunded** | Refunds made in the period. An order refunded twice counts twice |
| **Orders by status** | The orders paid in the period, by where they are now |
| **Orders by state** | The same orders by the state of the delivery address. A pickup counts in the store's state |

All cards follow the period you choose at the top. Select a status to open those orders.

## Two ways to count a cancelled order

**Cancelled** at the top and **Cancelled** in **Orders by status** can differ, and both are right:

- The card at the top counts what **happened** in these days.
- **Orders by status** follows the orders **paid** in these days to where they are now.

For example, an order is paid on 31 May and cancelled on 1 June. For June, the card counts the cancellation. **Orders by status** for June does not, because the order was paid in May.

## Why a number is missing

| What you see | Why |
| --- | --- |
| "Shown once" a number "or more orders were paid." | A share of a few orders would mislead |
| **No orders were shipped in this period.** | There is nothing to measure |
| **Not recorded** in **Orders by state** | The order is older than this figure |
