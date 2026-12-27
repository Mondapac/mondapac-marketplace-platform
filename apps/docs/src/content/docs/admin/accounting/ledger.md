---
title: Read the ledger of all sellers
description: See every sale, commission, refund and dispute row of every seller, narrow the list, and export it.
reviewed: 2026-12-27
covers:
  - admin:/ledger
sources:
  - apps/admin/messages/en.json#ledger
  - apps/admin/messages/en.json#commission.ledger
  - apps/admin/src/ledger/market-ledger-list.tsx
  - apps/admin/src/ledger/list/market-ledger-query.ts
  - apps/api/src/modules/commission-payouts/application/market-ledger-flow.ts
---

The ledger is the record of the money between Mondapac and its sellers. Each row is one fact: a sale, a delivery fee, a commission, a refund. The **Ledger** page shows the rows of every seller in one list. The page of a seller shows the same rows for that seller only, with totals.

You can only read here. No row can be changed or deleted, by anyone.

- <i class="i-receipt"></i> **Where:** in the menu of the admin panel, under **Accounting**, select **Ledger**.
- <i class="i-users"></i> **Who can use it:** admins whose role has `commission-payouts.settlement.view`.

## Read a row

| Column | What it says |
| --- | --- |
| **Kind** | What happened: **Sale**, **Shipping**, **Commission**, **Refund of sale** and so on |
| **Amount** | A minus means the money is taken from the seller's balance. No sign means it is added, unless the row says **Credit or debit not known** |
| **Seller** | The store. Select it to open the seller |
| **Order** | The order the row belongs to. Select it to open the order |
| **Recorded on** | When the row was written, in your time zone |

**Columns** adds more: when it occurred, the seller order, the order line, the rate and what it applies to, the part a reward took off, the refund or dispute behind the row, and the row's own ID.

## Find rows

The list opens on the last 30 days. Remove the filter **Recorded on is Last 30 days** to see all dates.

- **Search** takes part of a store name, a full order reference such as MP-7K3D-9QXA, or a full order ID or seller order ID. For an order, the filter for the last 30 days is removed, so you also find old orders. The number of one seller's part, such as MP-7K3D-9QXA-2, finds the rows of the whole order.
- **Filter** narrows by seller, kind, credit or debit, date and amount.
- To see one seller, open the **Actions** menu of a row and select **Show only this seller**. This shows the seller's rows of all dates.

The ledger is long, so some things need a date filter, one seller or one order first:

| Without any of the three | With one of them |
| --- | --- |
| Newest rows first, with **Previous** and **Next** | Every sort. Page numbers and a total too, if your Market uses page numbers |
| Filter by credit or debit | Every filter, and the search by store name |

To keep a filter as a tab, see [Save a filter in the accounting lists](/admin/accounting/saved-filters/). The seller and the search text are not saved, so a filter by kind or amount can be saved only together with dates.

## Get a file

1. Tick the rows, or tick the whole page and select **Select all matching**.
2. Select **Bulk action**, then **Export**.
3. Choose CSV or XLSX.

The file has the names and the full IDs, and the extra columns you chose. One file holds at most 10,000 rows. For more, export one period after the other.

## Who can do what

| To do this | The role needs |
| --- | --- |
| Open the page and export | `commission-payouts.settlement.view` |
| See order references, search by them and open orders | `ordering.order.view` |
| Filter by seller and open sellers | `sellers.seller.view` |
| Share a saved filter with every admin | `commission-payouts.saved-filter.share` |

## Example

A seller asks why a payout in December was low. Sara opens **Ledger**, searches for the store and sees two rows **Refund of sale** with a minus. She selects the order of the first one and reads there why it was refunded.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| "Choose dates, one seller or one order" | You search by store name, or filter by kind or amount, on all dates | Select **Show the last 30 days**, or choose a seller |
| "No ledger rows match" | Nothing fits, or it is older than the chosen dates | Select **Show all dates**. If you do not see it, choose other dates or one seller, or select **Clear all** |
| "The search matched too many stores." | The text is in too many store names | Type more of the store name |
| "The search can't be run right now." | The names or references could not be looked up | Try again, or clear the search |
| **Unknown kind**, and "Credit or debit not known" | A newer version of Mondapac wrote the row | Nothing is lost. Reload the page after the update of the panel |
| "Order" or "Seller" with eight letters and numbers | Your role may not see orders, or the name could not be loaded | Point at it to see the whole ID |
