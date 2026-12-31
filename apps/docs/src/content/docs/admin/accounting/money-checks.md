---
title: Check that the money agrees
description: See what the nightly money checks found, find the cause of a difference and close it with a reason.
reviewed: 2026-12-31
covers:
  - admin:/money-checks
  - admin:/money-checks/[differenceId]
sources:
  - apps/admin/messages/en.json#money-checks
  - apps/admin/src/money-checks/checks-table.tsx
  - apps/admin/src/money-checks/close-dialog.tsx
  - apps/admin/src/money-checks/difference-detail.tsx
  - apps/api/src/modules/commission-payouts/application/admin-money-check-flow.ts
  - apps/api/src/modules/commission-payouts/domain/money-check.ts
---

Every night Mondapac compares its own records with Stripe, and its own books with each other. This page shows what each check found and every difference that waits for you. Nothing is corrected by itself.

- <i class="i-clipboard"></i> **Where:** in the menu of the admin panel, under **Accounting**, select **Money checks**. The number beside it is how many differences are open.
- <i class="i-users"></i> **Who can use it:** admins whose role can see money checks. Closing a difference needs a permission of its own and your two-step code.

## The checks

| Check | What it compares |
| --- | --- |
| **Buyer payments** | Paid orders with the charges at Stripe |
| **Refunds** | Our refunds with the refunds at Stripe |
| **Seller transfers** | Payouts to sellers with the transfers at Stripe |
| **Stripe fees** | The fees we stored with the fees Stripe took |
| **Disputes** | The money the bank took for disputes, and gave back, with our disputes |
| **Seller ledger** | What each payout took for its orders with the seller's balance and our main books |
| **Store credit** | Every wallet balance with the credit history |
| **Commission rewards** | What each reward gave with its records |

The work starts at three o'clock at night, in the time zone of the market. The first five checks compare with Stripe. If Stripe answers with test and real payments mixed, they say **Not run**.

## What the result means

| Result | What it means |
| --- | --- |
| **Match** | Last night's check ran and nothing is open |
| **1 difference, $22.50** | One difference is open, and how much money it is about. Select it to see only the differences of that check |
| **Not run** | Last night has no answer. The reason is below it. This never means that the money agrees |
| **2 days not checked** | Last night's check ran, but older days have no answer. We try them again every hour for a month. After that a day is too old for the check: compare it by hand in the Stripe Dashboard. The check then does not say **Match** again |

A check that did not run is tried again every hour.

## Find the cause

1. In the list **Differences**, select a difference.
2. Under **The two records**, compare the amounts and the states. **Not there** means that one side does not know this money.
3. Under **Summary**, open the payout, the order or the seller. Use the **Stripe ID** to find the same record in the Stripe Dashboard.
4. Correct the cause where it is: in our records or at Stripe.

When both records agree again, the difference becomes **Cleared** by itself on a later night. You do not have to close it.

## Close a difference

Close a difference when you know the cause and nothing more will change.

1. Select **Close difference**. In the list, it is **Close…** in the **Actions** menu of the row.
2. Choose the **Reason**.
3. Select **Close difference** and enter your two-step code. The code opens this one difference only.

Closing changes no amount. You cannot open the difference again, and we do not report the same two figures again. If the figures change, you get a new difference.

## When a seller's payouts stop

A difference in **Seller transfers** stops all payouts of that seller, so that no money is sent twice. Other sellers get their money as usual. The page of the difference lists each seller under **Payouts on hold**.

The hold stays until an admin releases it, also after the difference is cleared or closed. Release it on the seller's page.

## Search, filter and export

Search by a part of the store name, or by a full ID: of an order, a payout or a refund, or one from Stripe such as `tr_1Abc`. The tabs show the open, closed, cleared and all differences. Filter by check and by the day it was found. Select rows and use **Bulk action** to export them. You can keep a filter as a tab, see [Saved filters](/admin/accounting/saved-filters/).

## If something is not right

| You see | What to do |
| --- | --- |
| **This difference is no longer open** | Another admin closed it, or it cleared meanwhile. The page shows the latest |
| There is no **Close difference** button | The difference is not open, or your role cannot close it |
| **Not run** for more than one night | Read the reason below it. If it names Stripe or our own records and stays, tell support |
