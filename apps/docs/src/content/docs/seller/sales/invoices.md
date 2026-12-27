---
title: Invoices
description: See the invoice that Mondapac issued in your name for an order, and print it.
reviewed: 2026-12-27
covers:
  - seller:/orders/[sellerOrderId]/invoice
offByDefault:
  switch: Numbered invoices
  where: tax.invoice.enabled in config/markets/AU.json
  before:
    - The tax adviser's answer on Tax invoices for sellers is recorded and confirmed under Adviser answers
    - The Seller terms with the clause that lets Mondapac issue invoices are published and accepted
    - The tax adviser's answer on Refund documents is recorded and confirmed under Adviser answers
    - The GST status of every approved seller is known
sources:
  - apps/seller/messages/en.json#orders.invoice
  - apps/seller/src/orders/invoice.tsx
  - packages/ui/src/order/invoice-sheet.tsx
---

Mondapac issues an invoice in your name for every order that a customer pays. The customer finds it in their account. You find the same invoice here.

- <i class="i-layout"></i> **Where:** open an order and select **View invoice**.
- <i class="i-users"></i> **Who can use it:** members of your team whose role lets them see orders.

## What it shows

| You, on the day of the order | Title | GST |
| --- | --- | --- |
| Registered for GST | **Tax invoice** | The GST of every item, and the total |
| Not registered | **Invoice** | None. The invoice says so |

- **Number:** your own numbers, from INV-000001, one after the other.
- **Seller:** your legal name, store name and ABN, as Mondapac approved them.
- **Delivery:** not in the sums, because Mondapac supplies the delivery.
- **Paid by Mondapac:** the part of a discount that Mondapac pays. It does not lower your sale or its GST.

For big orders the law asks for the customer's name. It is on the customer's copy only. Yours says that it is there.

## Refunds

An invoice never changes. When items of the order are refunded, Mondapac issues a note in your name, and you find it on the same page after the invoice.

- **Adjustment note:** when you were registered for GST on the day of the order. It shows the GST that is given back.
- **Refund note:** when you were not registered. It shows no GST.
- **Number:** separate numbers from ADJ-000001. The note also names its invoice.
- **Part that Mondapac had paid:** the note takes back the whole price of the item. **Refunded to the buyer for these items** is the part that the buyer had paid.
- **When:** for every refund of items, also a small one, about a minute after the refund succeeded. A refund of the delivery alone has none, because Mondapac supplies the delivery.

Example: a customer buys two items at $55.00 each and returns one. The adjustment note shows $55.00, with $5.00 of GST.

## Print it

Select **Print or save as PDF**. To keep a file, choose **Save as PDF** in the print window.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| No **View invoice** button | The invoice is not ready yet, or the order was paid before invoices began | Wait some minutes and reload the page |
| Still no button for a new order | Your ABN is missing or not approved | Check your business details, or contact Mondapac |
| No note for a refund | It is not ready yet, or the order has no invoice | Wait some minutes and reload the page |
| Your old name is on an invoice | It shows your details on the day it was issued | Nothing. An invoice never changes |
