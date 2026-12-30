---
title: Sales
description: See how much the marketplace sold in a period, from which categories, and whether the month reaches its target.
reviewed: 2026-12-30
covers:
  - admin:/analytics/sales
sources:
  - apps/admin/messages/en.json#dashboard.kpis.def
  - apps/admin/messages/en.json#dashboard.kpis.target
  - apps/admin/messages/en.json#dashboard.kpis.categories
  - apps/admin/src/analytics/sales.tsx
---

The **Sales** page under **Analytics** answers one question: is the marketplace selling more or less than before?

- <i class="i-chart"></i> **Where:** in the menu of the admin panel, open **Analytics**, then **Sales**.
- <i class="i-users"></i> **Who can use it:** admins who may see the sales figures or the orders. Each card shows only what your role can open.

![Sales analytics: the cards at the top and the revenue chart](../../../../assets/admin/rest/analytics-sales.webp)

## Choose the period

Choose **Today**, **7 days**, **30 days**, **This month** or **Custom** at the top. A custom period has at most 13 months and ends by today. The small figure beside a number compares it with the period before, for example the 30 days before these 30 days. Days are days on the clock of the Market.

## The cards

| Card | What it shows |
| --- | --- |
| **GMV (incl. GST)** | The goods of paid orders, with GST and without delivery. GMV is everything sellers sold, not what Mondapac earned |
| **Seller orders paid** | A cart bought from three stores counts as three |
| **Average order (incl. GST)** | GMV divided by the seller orders |
| **Refunded** | Goods refunded in the period, on the day of the refund. The order can be older. A rise is shown as worse |
| **Revenue analytics** | One point for each day, against the days before. Choose **GMV**, **Orders** or **Refunded** |
| **Monthly target** | This calendar month against its target, with a forecast. It does not follow the period |
| **Sales by category** | The five biggest categories by name, the rest as **Other** |

Select the **?** beside a title to read what a number counts. Select a point in the chart to open the orders of that day. **Export** saves one row for each day.

## Set the monthly target

1. In **Monthly target**, select **Edit**.
2. Enter the GMV you want each month and select **Save target**.

The target holds for every month until you change it. It changes nothing else on the platform. **On pace for** is an estimate: what was sold so far, for the time passed, stretched to the whole month. It appears from the 4th day.

## Example

It is 15 June and GMV is $30,000. The target is $50,000. Half of the month has passed, so the card says that the month is on pace for 120%, with a forecast of $60,000. If the last two weeks are quieter, the forecast goes down each day.

## Why a number is missing

| What you see | Why |
| --- | --- |
| **Too little in the previous period to compare.** | A percentage of a few orders would mislead |
| **Not enough data yet** | Categories are ranked only after a number of orders |
| **No monthly target is set** | Nobody set one, or it was removed |
| "A change of the target already waits for review in System requests." | Your market reviews this change. Decide it there first |
