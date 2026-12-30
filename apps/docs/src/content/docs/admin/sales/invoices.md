---
title: Invoices
description: Find the order confirmations and credit notes of all orders, and print or save them.
reviewed: 2026-12-30
sidebar:
  order: 4
covers:
  - admin:/invoices
sources:
  - apps/admin/messages/en.json#invoices
---

All papers of all orders in one list. Use it when a buyer, a store or your bookkeeper asks for a copy.

- <i class="i-file"></i> **Where:** in the menu, under **Sales**, select **Invoices**.
- <i class="i-users"></i> **Who can use it:** admins who can see orders.

![The list of order confirmations, grouped by order](../../../../assets/admin/daily/invoices.webp)

## Which paper is which

| Paper | Made | What it is |
| --- | --- | --- |
| <i class="i-receipt"></i> **Order confirmation** | When the order is paid, one for each store | Shows what was bought. It is not a tax invoice |
| <i class="i-arrow-left"></i> **Credit note** | When a refund has gone through | Shows what was given back. It is not a tax document either |
| <i class="i-file"></i> **Invoice** | When numbered invoices are switched on | The real invoice, with a number. See [Invoices of an order](/admin/accounting/invoices-of-an-order/) |

An order that was never paid has no paper.

## Find and save a paper

1. Choose the tab **Order confirmations** or **Credit notes**.
2. Choose how the list looks: **By order** puts the papers of one order together, **Table** shows one row for each paper.
3. Search for the order number, or set **Filter**, **Issued** to a period, such as **Last month**.
4. In **By order**, select **View** at an order confirmation to read it, or **Download PDF** to save it. A credit note has no printable copy yet: **View order** opens its order.

The column **Invoice number** says **None** for an order without a numbered invoice. It is not shown at first: choose it under **Columns**.

## Example

It is December, and a company buyer needs the papers of November. You set **Filter**, **Issued** to **Last month**, search for the buyer's email, and save the four order confirmations as PDF. You send them only to the email address of the account, not to another address named in the request.

## If something goes wrong

| You see | Why | What to do |
| --- | --- | --- |
| The order is not in the list | It was not paid | Open the order and look at **Payment** |
| **Not recorded** in the column **Tax** | An item was placed before its tax was recorded | It is an old order. Ask your finance team |
| "Buyer details are hidden for your role." | Your role cannot see customers | Ask a colleague who can |
| No credit note for a refund | The refund has not gone through yet | See [Refunds](/admin/sales/refunds/) |
