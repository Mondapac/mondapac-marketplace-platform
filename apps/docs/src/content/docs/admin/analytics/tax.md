---
title: Tax
description: See the GST Mondapac owes for a period, and the GST each seller owes on its own sales.
reviewed: 2026-12-27
covers:
  - admin:/analytics/tax
sources:
  - apps/admin/messages/en.json#analytics.tax
  - apps/admin/messages/en.json#analytics.tax-sellers
  - apps/admin/src/analytics/tax/tax-view.tsx
  - apps/admin/src/analytics/tax/own-tax-card.tsx
  - apps/admin/src/analytics/tax/sellers-list.tsx
  - apps/api/src/modules/reporting/domain/own-tax-report.ts
  - apps/api/src/modules/reporting/domain/seller-tax-list.ts
---

The **Tax** page under **Analytics** holds two reports for the same days. The first is the GST that Mondapac owes. The second is the GST that each seller owes for itself. They are never added together.

- <i class="i-chart"></i> **Where:** in the menu of the admin panel, open **Analytics**, then **Tax**.
- <i class="i-users"></i> **Who can use it:** Platform Administrators. Three permissions open it: one for the page, one for the list of sellers by name, and one for the files.

Both reports are estimates from what the platform recorded. They are not a BAS and not tax advice.

## Choose the period

The page opens on this month or this quarter, as **Report period** in **Tax settings** says. Choose **This quarter**, **Last quarter**, **This month**, **Last month** or **Custom**. A custom period has at most 13 months. Quarters follow the first month of the tax year.

## Mondapac's GST

What this card shows depends on Mondapac's own GST status, which is recorded in **Tax settings**.

| Status | What you see |
| --- | --- |
| Registered | The GST collected, the GST paid on costs, and what is left to pay |
| Not registered | The income of the last 12 months beside the limit at which Mondapac must register. A warning shows when it comes close. When the period also holds refunds of orders from while Mondapac was registered, or from when its status was not recorded, they are below it |
| Not set | No figure, and a link to **Tax settings** |

While Mondapac is registered, the table has these rows:

| Row | What it counts |
| --- | --- |
| **Commission, after refunds** | The commission on sales, less what was given back |
| **Delivery charged, after refunds** | What buyers paid Mondapac for courier delivery, less refunds |
| **Courier invoices** | The invoices of the couriers. Their GST is claimed back |
| **Card and dispute fees** | What Stripe kept for card payments and disputes. Its GST is claimed back |

**GST to pay** is the GST of the first two rows less the GST of the last two. When costs hold more GST than sales, the page says **GST refund due**. When nothing is known of the sales or of the costs, or when a refund would come out while GST of some sales is still unknown, the page says **Unknown** instead of an amount.

For example, a quarter with $6,120.00 GST on commission and $1,840.00 on delivery collected $7,960.00. Courier invoices and card fees held $3,839.60. The GST to pay is $4,120.40.

A sale counts on the day it was paid. A refund counts on the day it was made, also when the sale was in an earlier period. An invoice counts on its own date. So the amounts can differ from **Net revenue** on the Finance page.

GST that was charged on deliveries while Mondapac was not registered, or while its status was not recorded, has its own line and is in no total. Ask your tax adviser what to do with it. In the income of 12 months it counts as income.

## Sellers' GST

The boxes at the top add up all sellers. The list below has one row for each seller, with its sales, refunds and GST. You can search by store name, filter, sort, choose columns, save filters and export. **Show these sellers** in the box **Orders and refunds without saved GST** opens the list on the sellers whose GST is not complete.

A seller whose status changed in the period has two rows, one for each status. The GST of a sale is the one saved on the order when it was placed. Days follow the clock of the seller's own store.

| In the GST columns | Meaning |
| --- | --- |
| An amount | The seller was registered for GST |
| **Not applicable** | The seller was not registered, so there is no GST in its prices |
| **Unknown** | Nobody recorded a status, or no GST was saved. It does not mean zero |
| An amount with **So far (incomplete)** | Some orders of the seller have no saved GST, so the amount is too low |

## Export a file

- **Export** at the top saves Mondapac's GST, row by row.
- **Bulk action**, then **Export**, above the list saves the sellers that match your search and filters, or only the ones you ticked.

Both come as CSV or XLSX. Each export is written to the audit log, without a store name.

## Why a number is missing

| What you see | Why |
| --- | --- |
| **Waiting for tax adviser** | The answer of the tax adviser about this row is not recorded in **Tax settings** yet |
| **So far (incomplete)** | Something is left out. The list above the table says what |
| **Older orders are still being read** | The platform is still working through orders from before this report. Figures show when it is done |
| **Some older orders could not be read** | The figures would be too low, so none is shown. Tell the technical team |
| **GST counted from … to …** | Mondapac was registered for a part of the period only |

Some costs are never in this report: rent, wages and other costs outside the platform, and a few Stripe fees that Stripe does not tie to an order.
