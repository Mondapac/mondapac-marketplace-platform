---
title: Finance
description: See what Mondapac earned in a period, what that is made of, and how many payouts and orders have a problem.
reviewed: 2026-12-31
covers:
  - admin:/analytics/finance
sources:
  - apps/admin/messages/en.json#dashboard.kpis.net
  - apps/admin/messages/en.json#dashboard.kpis.breakdown
  - apps/admin/messages/en.json#dashboard.kpis.def
  - apps/admin/src/analytics/finance.tsx
---

The **Finance** page under **Analytics** shows what is left for Mondapac after the costs of each order. **Sales** shows what sellers sold. This page shows what Mondapac earned.

- <i class="i-wallet"></i> **Where:** in the menu of the admin panel, open **Analytics**, then **Finance**.
- <i class="i-users"></i> **Who can use it:** admins whose role has `commission-payouts.settlement.view`, or both `commission-payouts.dispute.view` and `ordering.order.view`. The net revenue, the take rate and the breakdown need access to payouts, delivery costs and the management of promotions. Without all three you see the commission instead.

## The cards

| Card | What it shows |
| --- | --- |
| **Mondapac net revenue** | What is left from the orders paid in the period |
| **Take rate** | Net revenue as a share of the goods sold, without GST |
| **Payouts on hold** | Active holds right now. It counts holds, not money, and does not follow the period |
| **Dispute rate** | Card disputes opened in the period, of the orders paid in it |

## Read the breakdown

**Net revenue breakdown** adds and takes away these parts:

| Part | Adds or takes away |
| --- | --- |
| **Commission** | Adds. Without GST, after what refunds gave back |
| **Delivery result** | Adds or takes away. See [Delivery costs](/admin/analytics/delivery-costs/) |
| **Discounts Mondapac paid** | Takes away. On goods only |
| **Cashback and credits** | Takes away |
| **Refunds Mondapac paid** | Takes away |
| **Card and dispute fees** | Takes away |
| **Lost disputes** | Takes away, after what stores paid back |

Stripe also bills fees that belong to no order, such as those for payouts to sellers and for answering a dispute. They are not in net revenue. A line under the table shows their total for the period. It says so when the last days are not read yet, or when the amount is not known. Stripe is read twice a day.

Fixed costs such as servers and salaries are not in net revenue either. So net revenue is not profit.

If you may see the tax report, the page also shows **Mondapac's GST**. It is an estimate, not a BAS, the GST return for the tax office. See [Tax](/admin/analytics/tax/).

## Why a past month changes

Everything about an order counts on the day it was paid. If an order of May is refunded in July, May goes down. For fixed files of an ended month, use [Month end](/admin/accounting/month-end/).

An order counts with all its parts or not at all. While a cost is still to come, the whole order is left out. The line under the table says how many are left out and why. No amount shows while too many orders are left out.

## Example

In April the commission is $6,000 and the delivery result is -$300. Discounts took $900, cashback $150, refunds $50 and fees $1,100. Nothing was lost in disputes. Net revenue is $3,500. The goods sold were $50,000 without GST, so the take rate is 7%.

## Why a number is missing

| What you see | Why |
| --- | --- |
| **Too early to tell** or **Not enough to tell** | Too few orders of the period have all their costs |
| **Not complete yet: past orders are still being added.** | The report is still reading older orders |
| **Shown after a week of matching ledger records.** | The platform first checks that the figures agree with the ledger |
| **Shown once net revenue has an amount.** | The take rate needs the net revenue |
