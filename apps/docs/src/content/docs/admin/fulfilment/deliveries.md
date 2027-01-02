---
title: Deliveries
description: See what each delivery cost and what the buyer paid, and check the invoices of the couriers.
reviewed: 2027-01-01
sidebar:
  order: 3
covers:
  - admin:/delivery-costs
  - admin:/delivery-costs/invoices/new
  - admin:/delivery-costs/invoices/[invoiceId]
sources:
  - apps/admin/messages/en.json#delivery-costs.tab-title
  - apps/admin/messages/en.json#delivery-costs.invoices.add
  - apps/admin/messages/en.json#delivery-costs.invoices.check
  - apps/admin/messages/en.json#delivery-costs.invoices.lines
---

**Shipments** is about where a parcel is. **Deliveries** is about its money: what the buyer paid, what the courier took, and what was left. Here you also check the invoices that couriers send.

- <i class="i-wallet"></i> **Where:** in the menu, under **Fulfilment**, select **Deliveries**.
- <i class="i-users"></i> **Who can use it:** admins who can see deliveries. The columns with costs need an extra permission. Without it, they are not there.

## What each delivery cost

![The Deliveries list with the columns Buyer paid, Courier cost and Result](../../../../assets/admin/daily/deliveries.webp)

- <i class="i-wallet"></i> **Buyer paid**: what the buyer paid for delivery, after refunds.
- <i class="i-package"></i> **Courier cost**: what we pay. **Estimate** comes from what the courier says it charged, and from its quote while it has said nothing. **Confirmed** stands on an invoice you have checked.
- <i class="i-chart"></i> **Result**: the difference. With a minus, Mondapac paid the rest.

Under **Courier price** a small text says which price it is: **From the invoice**, **Charged by the courier**, **Booked price** or **Quote**. The first that is known counts, in this order. Waiting time and a cancellation stand apart, under **Courier fees**. Money that a courier gave back, and the ride of a courier that was replaced, stand under **Other courier charges**. No charge counts twice: once it is on a confirmed invoice, only the invoice counts.

Only Mondapac Drive says what it charged, and it is off by default.

Open the tab **Loss** for deliveries that cost more than the buyer paid. Free delivery is a common reason, and the column **Free delivery** shows it. **Cost over cap** shows open deliveries that cost more than the limit of the market. **View report** opens the figures of a period.

## Add an invoice of a courier

A courier sends an invoice, with a file that lists its charges.

1. On **Deliveries**, open **Invoices** and select **Add invoice**.
2. Choose the **Courier**. Type the **Invoice number**, the **Invoice date** and the **Invoice total**, as printed.
3. Choose the file, CSV or XLSX. A PDF cannot be read. The file itself is not kept. Then select **Match the columns**.
4. Say what each column is. You need the **Amount**, and the **Courier reference** or the **Order reference**. Leave names and addresses on **Do not import**.
5. Say where the GST is: in the amounts, in a column of its own, or not on this invoice.
6. If the file has words for the types of charge, match each one: **Delivery**, **Waiting**, **Return**, **Cancellation**, **Adjustment** or **Other**.
7. Select **Check invoice**. The invoice is added. Then select **Check the lines**.

![The form for a new courier invoice](../../../../assets/admin/daily/courier-invoice-new.webp)

## Check the lines

![A courier invoice with its total, our estimate, the difference and the lines that need a decision](../../../../assets/admin/daily/courier-invoice.webp)

Lines that agree with our own deliveries are done. The rest stand under **Problems**, and each needs a decision.

| Result | What it means | You can |
| --- | --- | --- |
| **Price different** | We expected another price | **Accept** or **Dispute** |
| **Extra charge** | A fee for waiting, a return or a cancelled job | **Accept** or **Dispute** |
| **Not found** | We know no such delivery | Only **Dispute** |
| **Already billed** | Another invoice or line has this charge | **Dispute**. If it is another kind of charge, select **Change type of charge…** first |

- <i class="i-check"></i> **Accept**: we agree. The billed amount becomes the cost, once the invoice is confirmed.
- <i class="i-mail"></i> **Dispute**: we do not agree. Our estimate stays, and you ask the courier.
- <i class="i-arrow-left"></i> **Undo** takes a decision back, as long as the invoice is not confirmed.

## Confirm the invoice

When no line is left, select **Confirm** and type your two-step code. The costs of the deliveries change from **Estimate** to **Confirmed**. Disputed lines stay open. When the courier answers, select **Accept** to accept the charge, or **Close** when you do not have to pay it. A line that was not found or already billed can only be closed. Neither can be undone.

If you made a mistake, select **Void** and write a reason. For a confirmed invoice you type your two-step code again. The costs go back to the estimates, and you can add the invoice again. A voided invoice cannot be brought back.

Confirming an invoice does not pay the courier. It only makes the figures right.

## Example

A courier bills $1,926.20 for a week, and our estimate is $1,880.00. Four lines stand under **Problems**. Two are waiting fees, which you accept after a look at the orders. One price is $18.00 instead of $12.00, and you dispute it. One delivery is unknown to us, and you dispute it too. You confirm the invoice, and send the two lines to the courier.

## If something goes wrong

| You see | Why | What to do |
| --- | --- | --- |
| "The total does not match the file" | The total you typed and the lines differ | Select **Void**, and add the invoice again with the right total |
| "This courier already has an invoice with this number." | It was added before | Look in the list, or void the other one |
| "The GST of this invoice is not known" | The file has no GST column | Select **Enter GST** and copy the GST total printed on the invoice |
| "The file has a formula. Replace it with its value." | Only plain values are read | Paste the values into a new sheet |
| "Another confirmed invoice already counts the charges in file rows …" | The courier billed it twice | Undo your decision on that line, and dispute it |
