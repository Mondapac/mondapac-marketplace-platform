---
title: Commission and payouts
description: Change what Mondapac keeps of each sale and how long sellers have to answer a disputed payment, from a day you choose.
reviewed: 2026-12-27
covers:
  - admin:/settings/commission-payouts
sources:
  - apps/admin/messages/en.json#commission-settings
  - apps/admin/src/commission-settings/commission-panel.tsx
  - apps/admin/src/commission-settings/commission-dialogs.tsx
  - apps/api/src/modules/commission-payouts/domain/market-commission-change.ts
---

This page shows the commission that sellers pay now, the deadline a seller gets when a customer disputes a payment, and the change that comes next. You choose the new number and the day it starts. The platform uses it from that day on, without a new release.

- <i class="i-layout"></i> **Where:** in the menu of the admin panel, open **Settings**, then **Commission and payouts**.
- <i class="i-users"></i> **Who can use it:** Platform Administrators. Every change needs a reason and a two-step code. A role with **Commission settings: view** can read the page.

## What you can change

| Setting | What it decides | Limits |
| --- | --- | --- |
| **General rate** | The share of a sale, without GST, for sellers who have no rate of their own | 0% to 30% |
| **Seller's exclusive customers** | The lower commission on sales to customers a seller brought to Mondapac: how much off the rate, the lowest rate, and for how many months | 0.01% to 100% off, not below 0% to 30%, 1 to 60 months |
| **Seller's deadline**, under **Disputes** | How many days before the bank's own date a seller has to contact you about a disputed payment. More days give sellers less time | 1 to 14 days |

**Starting value** means that nobody has changed the setting yet.

The table **Other rates in use** says where else a commission comes from, with a link to the page where you change it. **Safety limits of payouts** are only shown here. They change with a new release.

## Change a setting

1. Select **Change** in its row.
2. Write the new number and choose the start day. A change starts at 00:00 in the time of the market.
3. Select **Check change**. You see how many sellers it touches and, for the commission, what the sales of the last 30 days bring at today's numbers and at the new ones. Nothing is saved yet.
4. Write a reason. Only admins see it. Select **Schedule**.
5. Enter your two-step code. It works only for the change you just saw.

For the commission, the sums are sales before refunds. Sellers with their own rate are not in them. They compare two numbers, they do not say what you will earn.

## When it starts, and what sellers are told

| The change | It can start | Sellers are told |
| --- | --- | --- |
| Costs sellers more: a higher rate, less off, a higher lowest rate or fewer months | 30 days after you schedule it | By email and in their panel, when you schedule it |
| Better for sellers | 3 days after you schedule it | In their panel, when it starts |
| The seller's deadline, longer or shorter | The next day | In their panel, when it starts |

If one number is better and another is worse, the longer wait counts. If the day you chose is too early, the window offers the first possible day.

- An order keeps the commission it was placed with.
- New terms for exclusive customers are for customers who join after the start. Customers that sellers already have keep the terms they joined with.
- A new deadline is for disputes opened from the start. Open disputes keep the deadline they have. The notice says that sellers get more or less time, never the number of days, because it would tell them the bank's date.
- Do not clear a seller's own rate while a higher general rate waits. That seller has not been told about the rise.
- Every admin who can change the commission, you included, gets a notice when a change is scheduled, cancelled or in force.

## Cancel a change

One change of each setting can wait at a time. Select **View** in its row, then **Cancel change…**. Write a reason and enter your code. This works until 2 minutes before the start. Sellers who were told about the change get an email and a notice that it is cancelled.

**History** shows every change, who scheduled or cancelled it, and why.

## Example

Today is 27 December and the general rate is 15%. You select **Change**, write 16 and choose 1 March. The window says that 186 of 200 sellers pay this rate, and that the last 30 days would have brought $13,120 instead of $12,300. You write "Yearly price review" and enter your code. Sellers get an email the same day. An order placed on 28 February pays 15%, one placed on 1 March pays 16%.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| "Somebody else changed this meanwhile" | Another admin scheduled or cancelled a change while your window was open | Select **Show it as it is now** and start again |
| "This change has started, or starts within 2 minutes" | It is too late to cancel | Schedule another change |
| "The commission in force cannot be read" | The stored value is damaged. Checkout stops instead of guessing a rate | Tell a developer at once |
