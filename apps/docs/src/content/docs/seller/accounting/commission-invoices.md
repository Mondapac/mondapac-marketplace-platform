---
title: Tax invoices for the commission
description: Get the tax invoice for the commission that Mondapac took from a payout.
reviewed: 2026-12-30
covers:
  - seller:/earnings/payouts/[payoutId]/invoice
offByDefault:
  switch: Commission invoices
  where: tax.commissionInvoice.enabled in config/markets/AU.json
  before:
    - Mondapac is registered for GST, and its registration is recorded in Tax settings
    - The tax adviser's answers on Mondapac's own GST registration, on GST on commission and on Refund documents are recorded and confirmed under Adviser answers
    - Mondapac's legal name and ABN are filled in under Settings, General, Business details
sources:
  - apps/seller/messages/en.json#payouts.invoice
  - apps/seller/src/earnings/payout/commission-invoice.tsx
  - packages/ui/src/order/commission-invoice-sheet.tsx
---

When Mondapac adds GST to its commission, you get a tax invoice for it. There is one invoice for each payout, ready about a minute after the payout is paid. Give it to your accountant with your other papers.

- <i class="i-receipt"></i> **Where:** open **Earnings**, select the day of a payout under **Payout history**, then select **Tax invoice**.
- <i class="i-users"></i> **Who can use it:** the owner of the store, and members with the role **Bookkeeper** or another role that lets them see earnings.

You have nothing to pay. The amount on the invoice was already taken from your balance.

## What is on the invoice

- **From** and **To:** Mondapac and your business, with the legal names and ABNs on the day of issue.
- **Commission** and **GST on commission:** two rows for each rate, with the number of orders and the value of their goods.
- **Orders that brought no payout:** an order can leave you nothing, for example after a refund of nearly everything. Its commission is on the invoice of your next payout.
- **Number:** your store has its own numbers without gaps, such as COM-7KQ4M-000001.

## Example

A payout has 12 orders with goods of $2,200.00 before GST. Your commission is 15% and GST is 10%.

| On the invoice | Amount |
| --- | --- |
| **Commission (15%)** | $330.00 |
| **GST on commission (10%)** | $33.00 |
| **Total (including GST)** | $363.00 |

## When a customer is refunded later

You get back the commission on the refunded goods, and the GST on it. The invoice does not change. You find an **Adjustment note** for the refund on the same page, after the invoice. It says how much less the invoice is now. If the refund is on your next invoice instead, that invoice has a row **Commission returned**.

A payout with very many refunds shows the newest 50 notes. Contact Mondapac for the older ones.

## Print or save

Select **Print or save as PDF**. The invoice and every note start on a page of their own.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| No **Tax invoice** button | No order in this payout has GST on the commission, or the payout was paid a moment ago | Wait a few minutes and reload the page. If there is still none, no invoice is needed |
| "The tax invoice could not be loaded" | The page could not reach Mondapac | Select **Try again** |
| Your legal name or ABN is wrong | The invoice shows what was on file on the day of issue | Contact Mondapac to correct your business details. New invoices have the new details |
| "The names on this document were removed" | The time to keep them has passed | Nothing. The number and the amounts are still here |
