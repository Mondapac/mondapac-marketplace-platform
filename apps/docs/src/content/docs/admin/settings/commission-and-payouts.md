---
title: Commission and payouts
description: Change what Mondapac keeps of each sale, when and how sellers are paid, and how long they have to answer a disputed payment.
reviewed: 2026-12-30
covers:
  - admin:/settings/commission-payouts
sources:
  - apps/admin/messages/en.json#commission-settings
  - apps/admin/src/commission-settings/commission-panel.tsx
  - apps/admin/src/commission-settings/commission-dialogs.tsx
  - apps/admin/src/commission-settings/payout-numbers.tsx
  - apps/admin/src/payouts/terms-card.tsx
  - apps/admin/src/commission/rate-card.tsx
  - apps/api/src/modules/commission-payouts/domain/market-commission-change.ts
  - apps/api/src/modules/commission-payouts/domain/payout-settings.ts
---

This page shows the commission that sellers pay now, when and how they are paid, the deadline a seller gets when a customer disputes a payment, and the change that comes next. You choose the new number and the day it starts. The platform uses it from that day on, without a new release.

- <i class="i-layout"></i> **Where:** in the menu of the admin panel, open **Settings**, then **Commission and payouts**.
- <i class="i-users"></i> **Who can use it:** Platform Administrators. Every change needs a reason and a two-step code. A role with **Commission settings: view** can read the page.

## What you can change

| Setting | What it decides | Limits |
| --- | --- | --- |
| **General rate** | The share of a sale, without GST, for sellers who have no rate of their own | 0% to 30% |
| **Seller's exclusive customers** | The lower commission on sales to customers a seller brought to Mondapac: how much off the rate, the lowest rate, and for how many months | 0.01% to 100% off, not below 0% to 30%, 1 to 60 months |
| **Payout days** | The days of the week on which sellers are paid | At least one day |
| **Payout time** | The time of day, on the clock of the seller's own place | 00:00 to 23:59 |
| **Smallest payout** | Less than this is not paid out. It is added to the next payout | Up to $1,000 in Australia |
| **Hold after courier delivery** | How long the money of an order is held after a courier delivered it | 7 to 60 days |
| **Hold when the seller marks it delivered** | The same, when only the seller says that the order was delivered | 7 to 60 days |
| **Approval of payouts** | Whether an admin approves each payout before it is sent. A new seller's first payout always waits for an admin | Automatic, or by an admin |
| **Seller's deadline**, under **Disputes** | How many days before the bank's own date a seller has to contact you about a disputed payment. More days give sellers less time | 1 to 14 days |

**Starting value** means that nobody has changed the setting yet.

The table **Other rates in use** says where else a commission comes from, with a link to the page where you change it. For **Sellers with their own rate** the link opens the list of those sellers. **Rates by category** says how many categories cost more or less than the general rate: see [Commission by category](/admin/settings/commission-by-category/). **Safety limits of payouts** are only shown here. They change with a new release.

## Change a setting

1. Select **Change** in its row.
2. Write the new value and choose the start day. A change starts at 00:00 in the time of the market. For payout terms you can also choose **As soon as allowed**: the window then finds the first possible start.
3. Select **Check change**. You see how many sellers it touches and, for the commission, what the sales of the last 30 days bring at today's numbers and at the new ones. Nothing is saved yet.
4. Write a reason. Only admins see it. Select **Schedule**.
5. Enter your two-step code. It works only for the change you just saw.

For the commission, the sums are sales before refunds. Sellers with their own rate are not in them. They compare two numbers, they do not say what you will earn.

## When it starts, and what sellers are told

| The change | It can start | Sellers are told |
| --- | --- | --- |
| Worse for sellers: a higher rate, less off, a higher lowest rate or fewer months; a payout day taken away, a larger smallest payout or more days on hold | 30 days after you schedule it | By email and in their panel, when you schedule it |
| Better for sellers: a lower rate, fewer days on hold, or payouts without an admin's approval | 3 days after you schedule it | In their panel, when it starts |
| Any other change of the payout terms: more payout days, another time, a lower smallest payout, or approval by an admin | At once, within 2 minutes | In their panel, when it starts |
| The seller's deadline, longer or shorter | The next day | In their panel, when it starts |

If one number is better and another is worse, the longer wait counts. If the day you chose is too early, the window offers the first possible day.

- An order keeps the commission it was placed with.
- New terms for exclusive customers are for customers who join after the start. Customers that sellers already have keep the terms they joined with.
- New days on hold are for orders placed from the start. To hold the money of an earlier order longer, place a payout hold on the seller's page.
- The other payout terms are for payouts made from the start.
- A new deadline is for disputes opened from the start. Open disputes keep the deadline they have. The notice says that sellers get more or less time, never the number of days, because it would tell them the bank's date.
- Every admin who can change the commission, you included, gets a notice when a change is scheduled, cancelled or in force.

## A commission rate for one seller

A seller can have a commission rate of its own. The general rate then no longer counts for this seller. Open the seller's page, then the tab **Money** and the card **Commission**.

1. Select **Change the rate**, or **Set an own rate** when the seller is on the general rate.
2. Write the rate, 0% to 30%, and choose the start day. To give a seller the general rate again, select **Back to the general rate** instead, and choose the day.
3. Select **Check change**. You see what the seller pays from each day, also when a change of the general rate is already planned.
4. Write a reason, select **Schedule** and enter your code.

A higher rate for this seller waits 30 days and the seller gets an email. A lower one waits 3 days and the seller gets a notice in the panel. Going back to the general rate counts as a higher rate when the seller then pays more, also when the reason is a rise of the general rate that is still to come, or a category that costs more than the general rate. A change that leaves what the seller pays as it is may start at once. You cannot cancel a waiting change when a rise of the general rate, planned after it, would then reach the seller with less than 30 days of notice: cancel the planned rise first, or wait until the seller's own change starts. An order keeps the rate it was placed with.

The change opens a request in **System requests**, in the same way as for payout terms, described below. This needs the permission to edit commission rates.

To see who has a rate of their own, open **Sellers**, select **Filter** and choose **Commission rate** is **Own rate**. The same name is a column that you can add under **Columns**, and it is then in the exported file too. The filter and the column need the permission to see settlements.

## Payout terms for one seller

A seller can have payout terms of their own. Open the seller's page, then the tab **Money** and the card **Payout terms**. A value with the badge **Own value** belongs to this seller. The others are the general values of this page.

1. Select **Change** in the row of the term.
2. Write the value for this seller. If the seller already has a value of their own, you can turn off **Own value for this seller** to give them the general value again.
3. Select **Check change**. You see what the seller gets, also when a change of the general value is already planned.
4. Write a reason, select **Schedule** and enter your code.

The waiting times and the email are the same as above. The change also opens a request in **System requests**, where another admin looks at it. If they reject it before it starts, it is cancelled. If you cancel the change yourself, its request is closed. When the cancelled change was already approved, a new request asks another admin to look at the value that stays. You cannot decide or withdraw that one. This needs the permission to edit payout terms.

## Cancel a change

One change of each setting can wait at a time. Select **View** in its row, then **Cancel change…**. Write a reason and enter your code. This works until 2 minutes before the start. Sellers who were told about the change get an email and a notice that it is cancelled.

**History** shows every change, who scheduled or cancelled it, and why.

## Example

Today is 27 December and the general rate is 15%. You select **Change**, write 16 and choose 1 March. The window says that 186 of 200 sellers pay this rate, and that the last 30 days would have brought $13,120 instead of $12,300. You write "Yearly price review" and enter your code. Sellers get an email the same day. An order placed on 28 February pays 15%, one placed on 1 March pays 16%.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| "Somebody else changed this meanwhile" | Another admin scheduled or cancelled a change while your window was open | Select **Show latest values** and start again |
| "This change has started, or starts within 2 minutes" | It is too late to cancel | Schedule another change |
| "A change of the general value is waiting…" on a seller's page | What the seller gets depends on a change that can still be cancelled | Cancel that change first, or wait until it starts |
| "2 sellers have a planned change that would get too little notice…" | You change a general payout term, and a change for one seller that already waits would then be worse for that seller than was checked | Cancel the change of that seller on the seller's page, under **Money**, or wait until it starts |
| "This change starts in a few minutes" in **System requests** | It can no longer be cancelled, and it is not in force yet | Reject the request again after the start |
| "The commission in force cannot be read" | The stored value is damaged. Checkout stops instead of guessing a rate | Tell a developer at once |
