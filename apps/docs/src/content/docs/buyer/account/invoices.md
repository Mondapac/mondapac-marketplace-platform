---
title: Invoices
description: Find the invoice of an order in your account, and print it or save it as a PDF.
reviewed: 2026-12-27
covers:
  - web:/account/orders/[id]/invoice
offByDefault:
  switch: Numbered invoices
  where: tax.invoice.enabled in config/markets/AU.json
  before:
    - The tax adviser's answer on Tax invoices for sellers is recorded and confirmed under Adviser answers
    - The Seller terms with the clause that lets Mondapac issue invoices are published and accepted
    - The tax adviser's answer on Refund documents is recorded and confirmed under Adviser answers
    - The GST status of every approved seller is known
sources:
  - apps/web/messages/en.json#account.invoice
  - apps/web/src/account/invoice.tsx
---

Every order you pay has an invoice, ready about a minute after the payment. If you buy from several sellers in one order, each seller has its own invoice.

- <i class="i-layout"></i> **Where:** in your account, open **Orders**, choose the order and select **View invoice**.
- <i class="i-users"></i> **Who can use it:** only you, when you are logged in.

## What is on it

- **Tax invoice** or **Invoice:** a seller that is registered for GST gives you a tax invoice, with the GST of every item. A seller that is not registered charges no GST, so you get an invoice without it.
- **Your name:** on the invoices of big orders, because the law asks for it. For an order in Australia that is $1,000 or more today.
- **Paid by Mondapac:** the part of a discount that Mondapac paid for you. **You paid for these items** is what the items cost you, without the delivery.
- **Delivery:** the invoice mentions it, but it is not in the total. Mondapac supplies the delivery, not the seller.

## When you get a refund

Your invoice stays as it is. Each refund of items has a note of its own on the same page, after the invoice it belongs to, about a minute after the refund succeeded.

- **Adjustment note** or **Refund note:** a tax invoice gets an adjustment note, with the GST that is given back. An invoice without GST gets a refund note.
- **Part that Mondapac had paid:** the part of the price that Mondapac had paid for you. **Refunded to you for these items** is what you got back.
- **Delivery:** when your delivery was refunded too, the note mentions it. A refund of the delivery alone has no note.

## Print or save it

1. Select **Print or save as PDF**.
2. In the window of your browser, choose your printer or **Save as PDF**.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| No **View invoice** button | The invoice is not ready yet, or you paid before invoices began | Wait some minutes and reload the page. If it does not come, select **Get help with this order** |
| No note for a refund | It is not ready yet, or the order has no invoice | Wait some minutes and reload the page. You see the refund itself on the page of the order |
| Your name is wrong | An invoice shows your name on the day it was issued | Select **Get help with this order** |
