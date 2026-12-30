---
title: Close a month for the accountant
description: Download one package of files with the sales, refunds, fees, payouts and balances of a month.
reviewed: 2026-12-30
covers:
  - admin:/month-end
  - admin:/month-end/[month]
sources:
  - apps/admin/messages/en.json#month-end
  - apps/admin/src/month-end/month-end-list.tsx
  - apps/admin/src/month-end/month-end-detail.tsx
  - apps/admin/src/month-end/month-end-parts.tsx
  - apps/api/src/modules/reporting/application/month-end-files.ts
  - apps/api/src/modules/reporting/domain/month-end.ts
---

When a month is over, we put its money in one package for your accountant. It is a zip file with one Excel workbook and the same tables as CSV files. You do not have to collect them from many pages.

- <i class="i-zap"></i> **Where:** in the menu of the admin panel, under **Accounting**, select **Month end**.
- <i class="i-users"></i> **Who can use it:** admins whose role can see month end packages. Creating a package and downloading one are permissions of their own.

## Download a month

1. Select **Month end**. You see the months of one year. Choose another year at the top.
2. Beside the month, select **Download**. Or open the month first to read its figures.
3. Send the zip file to your accountant.

Every download is written down in the audit log.

## When the package is made

We make it by itself on the fourth day after the month ends, when the last days were checked. If you need it sooner, select **Create package** when the month is over. On the fourth day we look again, and make a new version if something changed. It takes a minute or two, and the page shows it when it is ready.

| Status | What it means |
| --- | --- |
| **No package** | Nobody asked for it yet, and the fourth day has not come |
| **Being made** | We are working on it |
| **Ready** | You can download it |
| **Ready, not complete** | You can download it, but a fee, a tax or a courier invoice of the month is not known yet. Create it again later |
| **Files deleted** | The time to keep the files is over. The figures are still on the page |
| **Failed** | The last try did not work. Open the month to see why. An older version stays there |

## A month is not locked

A refund, a late fee or a courier invoice can still change an old month. We do not look for this by ourselves yet. To get the newest figures, open the month and select **Create again**.

- If something changed, you get a new version. **Changed since version 1** shows each line before and after, and names the parts where only single rows changed, and the file `changes` in the package holds the same.
- If nothing changed, no new version is made, and the page says so. After an answer, wait 5 minutes before you ask for the same month again.
- Older versions stay as they were. You can still download them under **Versions**.

## What is in the package

| File | What it holds |
| --- | --- |
| `summary` | The totals of the month, the same as on the page |
| `changes` | What is different from the version before |
| `sales` | Goods and delivery of paid orders for each day, on the day they were paid. Orders cancelled later are in it, and their money is in the refunds |
| `refunds` | What was given back, on the day of the refund |
| `commission` | Commission charged and given back, with its tax |
| `payment-fees` | Card and dispute fees |
| `payouts` | Payouts sent to sellers |
| `courier-invoices` | What couriers billed |
| `store-credit` | What buyers held at the start and the end, and every kind of change |
| `seller-balances` | For each seller: the balance at the start, what was earned, the payouts, and the balance at the end |
| `money-checks` | What the nightly [money checks](/admin/accounting/money-checks/) found |

The file `README.txt` explains how the parts fit together. The days are days of the market, in its time zone. Sellers are named by their store name and ID. There are no names or addresses of buyers, and no bank details.

**Not known** means that we do not have the figure yet. It never means 0. Two currencies are never added up.

## Seller balances are not what you can pay out now

**Seller balances at the end** is what every seller is owed, or owes, on the last day of the month. A seller below zero makes the total smaller. Part of it may be too new to pay, or held. So it is not the amount we can pay out now.

## How long we keep the files

We keep the files of each version for 7 years, counted from the day it was made. This is a rule in [Law and tax rules](/admin/settings/law-and-tax-rules/), so you can change it there. After that the files are deleted for good. The figures on the page stay.

## If something is not right

| You see | What to do |
| --- | --- |
| **We are still reading older orders into the reports** | Try again later. This happens after a new release or a new market |
| **Two of our books do not agree for this month** | There is no package, because its figures could be wrong. Look at [Money checks](/admin/accounting/money-checks/), and tell support if nothing is open there |
| **The place where we keep the files does not answer** | Try again later |
| **This file is not the one we saved** | We did not give it to you. Select **Create again** to get a new file, and tell support |
| There is no **Download** button | Your role cannot download packages, or the files were deleted because their time is over |

The package is not a tax return, and it is not in the format of an accounting program such as Xero or MYOB. Your accountant can import the CSV files by hand.
