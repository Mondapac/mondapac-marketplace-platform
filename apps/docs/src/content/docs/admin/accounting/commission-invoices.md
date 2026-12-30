---
title: Tax invoices for the commission
description: Find, print and read the tax invoice that Mondapac issues to a seller for the commission of a payout.
reviewed: 2026-12-30
covers:
  - admin:/payouts/[payoutId]/invoice
offByDefault:
  switch: Commission invoices
  where: tax.commissionInvoice.enabled in config/markets/AU.json
  before:
    - Mondapac is registered for GST, and its registration is recorded in Tax settings
    - The tax adviser's answers on Mondapac's own GST registration, on GST on commission and on Refund documents are recorded and confirmed under Adviser answers
    - Mondapac's legal name and ABN are filled in under Settings, General, Business details
sources:
  - apps/admin/messages/en.json#payouts.invoice
  - apps/admin/src/payouts/commission-invoice.tsx
  - packages/ui/src/order/commission-invoice-sheet.tsx
  - apps/api/src/modules/commission-payouts/domain/commission-document.ts
  - apps/api/src/modules/commission-payouts/application/commission-document-flow.ts
---

Mondapac keeps a commission of every sale. Once Mondapac is registered for GST, it adds GST to that commission and owes the seller a tax invoice for it. The platform issues one invoice per payout, about a minute after the payout is paid. Nobody has to do anything.

- <i class="i-layout"></i> **Where:** open a payout and select **Tax invoice**. The button shows only when the payout has one.
- <i class="i-users"></i> **Who can use it:** a role that can see payouts and the ledger of sellers. The seller's name and ABN show only to a role that can also see the business details of sellers, and each time they are shown is written to the audit log. The seller sees the same document under **Earnings**.

## What is on the invoice

- **From** and **To:** Mondapac and the seller, with their legal names and ABNs on the day of issue. A seller without an ABN on file has none on the invoice.
- **Commission** and **GST on commission:** two rows for each rate, with the number of orders and the value of their goods.
- **Orders that brought no payout:** some orders leave the seller nothing, for example after a refund of nearly everything. Their commission is on the invoice of the next payout.
- **Number:** every seller has its own numbers without gaps, such as COM-7KQ4M-000001. The five characters in the middle belong to one seller.

Only orders placed while Mondapac was registered for GST are on it. A payout with none of them has no invoice.

## Example

A payout has 12 orders with goods of $2,200.00 before GST. The commission is 15% and GST is 10%.

| On the invoice | Amount |
| --- | --- |
| **Commission (15%)** | $330.00 |
| **GST on commission (10%)** | $33.00 |
| **Total (including GST)** | $363.00 |

The seller pays nothing: the amount was already taken from the seller's balance.

## Refunds after the invoice

An invoice is never changed or deleted. When a customer is refunded later, the commission on it goes back to the seller. The rule **Commission returned after a refund** in [Law and tax rules](/admin/settings/law-and-tax-rules/) decides how this is documented:

| Choice | What happens |
| --- | --- |
| **Its own adjustment note** (the starting value) | Each refund gets an **Adjustment note**, about a minute after the refund. You find it on the same page, after the invoice, with a number such as CMA-7KQ4M-000001 |
| **Taken off the next invoice** | The next invoice of the seller has a row **Commission returned**. If no invoice comes in the days that the rule sets, the refund gets an adjustment note after all |

The adviser has not said yet which one the law prefers. The page shows the newest 50 notes and says how many there are, also on paper.

## Print or save

Select **Print or save as PDF**. The invoice and every note start on a page of their own.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| No **Tax invoice** button on a paid payout | None of its orders has GST on the commission, or your role can't see the ledger of sellers | Nothing, or ask for a role that can |
| No button some minutes after a payout with GST on the commission | An answer is not confirmed under [Adviser answers](/admin/settings/adviser-answers/), or commission invoices are switched off | Confirm the answers. The payouts wait, and their invoices follow by themselves, also for payouts made while the switch was off |
| No new invoice for any seller | Mondapac's legal name or ABN is missing under **Settings**, **General**, **Business details** | Fill them in. The invoices follow by themselves |
| No invoice for one seller only | The seller's approved details have no legal name | Check the business details of the seller. The platform tries again by itself |
| "The seller's details can't be shown" | The name and ABN need the permission **sellers.business-details.view**, or they could not be read just now | Reload the page. If it stays, ask a Platform Administrator |
| "The names on this document were removed" | The time to keep them has passed | Nothing. The number and the amounts are still here |
