---
title: Invoices of an order
description: Find, print and read the invoices that Mondapac issues on behalf of the sellers of an order.
reviewed: 2026-12-27
covers:
  - admin:/orders/[orderId]/invoices
offByDefault:
  switch: Numbered invoices
  where: tax.invoice.enabled in config/markets/AU.json
  before:
    - The tax adviser's answer on Tax invoices for sellers is recorded and confirmed under Adviser answers
    - The Seller terms with the clause that lets Mondapac issue invoices are published and accepted
    - The refund documents (adjustment notes) are ready
    - The GST status of every approved seller is known
sources:
  - apps/admin/messages/en.json#orders.invoice
  - apps/admin/src/orders/order-invoices.tsx
  - packages/ui/src/order/invoice-sheet.tsx
  - apps/api/src/modules/ordering/domain/invoice.ts
  - apps/api/src/modules/ordering/application/invoicing-flow.ts
---

When a buyer pays, Mondapac issues one invoice for each seller in the order, in the seller's name. It is ready about a minute after the payment. Nobody has to do anything.

- <i class="i-layout"></i> **Where:** open an order. The invoices are in the card **Documents**. Select **View**.
- <i class="i-users"></i> **Who can use it:** everybody who can see orders. The buyer's name on an invoice shows only to a role that can also see customers.

## What an invoice shows

| The seller, on the day of the order | Title | GST |
| --- | --- | --- |
| Registered for GST | **Tax invoice** | The GST of every item, and the total |
| Not registered | **Invoice** | None. The invoice says so |

- **Number:** every seller has its own numbers, from INV-000001, without gaps. Two sellers can have the same number.
- **Seller:** the legal name, the store name and the ABN, as Mondapac approved them.
- **Buyer:** the name, when the whole order reaches **Buyer named from** in [Law and tax rules](/admin/settings/law-and-tax-rules/). The total of all sellers counts, not the part of one seller, together with a discount that Mondapac paid.
- **Delivery:** not in the sums. Mondapac supplies the delivery, not the seller, so the invoice only mentions it.

## Example: Mondapac pays a discount

An item costs $33.00 with GST in the price. Mondapac pays $8.00 of it.

| On the invoice | Amount |
| --- | --- |
| **Total (including GST)** | $33.00 |
| **GST in this total** | $3.00 |
| **Paid by Mondapac** | −$8.00 |
| **Paid by the buyer for these items** | $25.00 |

The GST follows the rule **GST when Mondapac pays a discount** that the order was placed under.

## Print or save an invoice

1. Select **Print**, or **Download PDF** to save it as a file.
2. Every seller's invoice starts on a page of its own.

To see many numbers at once, open **Invoices** in the menu and add the column **Invoice number**. Select a number to open the invoice. The export has it too.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| No invoice after some minutes | A registered seller has no ABN in its approved details, or the GST status was not known on the day of the order | Check the business details of the seller. Mondapac tries again by itself, after a longer wait each time. Without a known status the order gets no invoice: tell a developer |
| No invoice for any new order | The answer on **Tax invoices for sellers** is not confirmed under [Adviser answers](/admin/settings/adviser-answers/), or the limits in [Law and tax rules](/admin/settings/law-and-tax-rules/) are missing | Put them right. The orders wait, and their invoices follow by themselves |
| No invoice for a big order | Neither the account nor the delivery has a name for the buyer | Tell a developer |
| No invoice on a cancelled order | The order of that seller was cancelled before its invoice was ready | Nothing. The sale did not happen |
| No invoice on an old order | It was paid while invoices were switched off | Nothing. Such an order never gets one by itself |
| "The names on this invoice were removed" | The time to keep them has passed | Nothing. The number and the amounts are still here |

An invoice is never changed or deleted. A refund leaves it as it is.
