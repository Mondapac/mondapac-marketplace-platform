---
title: Find the order behind a payout or a dispute
description: Payouts and disputes show the order reference, a link to the order and the name of the admin who decided.
reviewed: 2026-12-30
sources:
  - apps/admin/src/sales/order-name.tsx
  - apps/admin/src/payouts/payout-detail.tsx
  - apps/admin/src/payouts/orders/payout-orders.tsx
  - apps/admin/src/disputes/dispute-detail.tsx
  - apps/admin/src/disputes/list/disputes-query.ts
  - apps/api/src/modules/ordering/contracts/ordering-order-labels.facade.ts
---

A buyer, a seller and you all use the same order reference, for example `MP-7K3D-9QXA`. Payouts and disputes show it too, so you can go from the money to the order without copying an ID.

- <i class="i-layout"></i> **Where:** in the menu of the admin panel, under **Accounting**: **Payouts**, **Disputes** and **Ledger**.
- <i class="i-users"></i> **Who can use it:** every admin who can see payouts, disputes or the ledger. To see references and open orders, your role also needs `ordering.order.view`.

## Read a reference

`MP-7K3D-9QXA` is the whole order. Each seller's part of it has its own number at the end, also when there is only one seller: `MP-7K3D-9QXA-1` is the first seller's part, `MP-7K3D-9QXA-2` the second's.

## From a payout to its orders

1. Open **Payouts** and select a payout.
2. Go to **Orders in this payout**. Each line is one seller's part of an order, with what it gave the payout: sales, delivery, commission and the rate of the day the buyer paid, refunds and net. The totals under the list go down to the amount transferred. To see this list, your role also needs `commission-payouts.settlement.view`.
3. Select a reference to open the order.

To find one order in a large payout, type its reference in the search box of the list. **Download statement** at the top gives one CSV or XLSX file with every order of the payout and its totals. It is not a tax invoice.

The **Approval** card names the admin who approved the payout. **You** means you did.

## Find the dispute of an order

1. Open **Disputes** and select the tab **All**.
2. Type the order reference in the search box and press Enter. Small letters and spaces are fine, and so is a reference without `MP` when it has its dash: `7K3D-9QXA`.
3. Select the reference in the list to open the case.

A reference with a seller's number, such as `MP-7K3D-9QXA-2`, finds the dispute of the whole order, because a bank disputes the whole payment. A full dispute ID or order ID and a part of a store name still work.

In the case, the order and each store are links when your role can open them. **Decided by** names the admin who recorded the decision, and **Recovery returned** the admin who gave the money back to the seller.

## Find the money of an order

Open **Ledger** and search for the reference. The list shows every row of that order, on all dates: the sale, the commission, refunds. See [Read the ledger of all sellers](/admin/accounting/ledger/).

## In the export

The file of **Disputes** has a column **Order reference** beside **Order ID**. The cell is empty when your role cannot see orders, or when the reference could not be read.

## Example

A buyer calls about order `MP-7K3D-9QXA`. Sara types it in **Disputes**, opens the case and sees that Dana recovered the loss from the seller on 22 October. She selects the order to see what was delivered.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| A short code such as **Order 1A2B3C4D** instead of a reference | Your role cannot see orders, or the reference could not be read just now | Reload the page. If it stays, ask for a role with `ordering.order.view` |
| The reference or the store is not a link | Your role cannot open orders, or sellers | Ask for a role with `ordering.order.view` or `sellers.seller.view` |
| **Another admin** and a short code | The name of that admin could not be read | Reload the page |
| "No disputes match" for a reference | The order has no dispute in this tab, or the reference has a typing mistake | Select **All** and check the reference |
| "No disputes match" for every reference | Your role cannot see orders, so the text was searched as a store name | Ask for a role with `ordering.order.view` |
| "This search can't be run." | The reference has the letter U, which references never use | Check the reference |
| "The disputes could not be loaded." | The search could not be done just now. It does not mean that there is no dispute | Select **Try again** |
