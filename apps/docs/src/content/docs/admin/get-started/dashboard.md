---
title: Dashboard
description: Read the state of the market in one look, and see what needs work now.
reviewed: 2026-12-30
sidebar:
  order: 4
covers:
  - admin:/
sources:
  - apps/admin/messages/en.json#dashboard
  - apps/admin/src/dashboard/dashboard.tsx
  - apps/admin/src/dashboard/added-cards.tsx
---

The dashboard is the first page after you sign in. The top half answers "how is the market doing", the rest answers "what do I do next".

- <i class="i-layout"></i> **Where:** in the menu, select **Dashboard**.
- <i class="i-users"></i> **Who can use it:** every admin. Each card appears only when your role may see its figures.

![The top of the dashboard: four figures, the revenue chart and the list Needs action](../../../../assets/admin/daily/dashboard.webp)

## Read the cards

Choose the **Period** at the top: **Today**, **7 days**, **30 days**, **This month** or **Custom**. The cards down to **Analytics highlights** follow it, except two: **Needs action** shows now, and **Monthly target** shows this month.

| Card | What it tells you |
| --- | --- |
| **GMV (incl. GST)** | The goods of the orders paid in the period, with GST and without delivery fees. Refunds are not taken off |
| **Seller orders paid** | How many orders the stores got. One cart bought from three stores is three seller orders |
| **Mondapac net revenue** | What is left for Mondapac: commission and the delivery result, less the discounts, cashback, credits, refunds, fees and lost disputes that Mondapac paid |
| **Average order (incl. GST)** | GMV divided by the seller orders |
| **Revenue analytics** | One point for each day, against the period before |
| **Needs action** | The queues with work in them, the most urgent first |
| **Monthly target** | This calendar month against the target. It does not follow the period you chose |
| **Analytics highlights** | One figure from each Analytics page. Select one to open that page for the same period |

Below them stand four cards about now. They do not follow the period:

- <i class="i-clock"></i> **Today so far** compares today with the same weekday last week, until the same time.
- <i class="i-package"></i> **Orders in progress** counts paid orders that are not delivered yet, at each stage.
- <i class="i-wallet"></i> **Money to sellers** shows what is on its way to banks and when the next payout run is.
- <i class="i-calendar"></i> **Next 7 days** lists what starts, ends or goes out by email.

To learn how a figure is counted, select the <i class="i-help"></i> sign beside its name.

:::note[Net revenue comes later than sales]
The cost of an order is known only some days after it was paid. Until enough orders have all their costs, the card says "Too early to tell" instead of showing a figure that would still change.
:::

## Set the monthly target

1. On the card **Monthly target**, select **Edit**.
2. Type the **Target GMV per month**.
3. Select **Save target**.

The target counts for every month until somebody changes it. It only changes this card. If **Approval rules** cover this area, another admin checks the change in **System requests**.

## Example

It is Tuesday, 10:15. **Today so far** shows $1,240 in sales, 18% more than last Tuesday until 10:15. **Needs action** shows "Orders waiting for the seller to accept: 3, Overdue by 20 min". Sam starts there: he selects the row, sees the three orders and calls the store.

## If something goes wrong

| You see | Why | What to do |
| --- | --- | --- |
| "Nothing to show here yet" | Your role has none of the cards | Use the menu |
| "Not enough data" or "Too early to compare" | A share of very few orders would mislead | Choose a longer period |
| "This could not be loaded. Reload the page to try again." | One card failed. The others are right | Reload the page |
| A figure differs from the one you saw a minute ago | Figures are read again every few minutes. The card says how old they are | Nothing |
