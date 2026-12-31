---
title: Approve and follow payouts
description: See the money that goes to sellers, approve a payout that waits, stop one, and find out why one was not sent.
reviewed: 2026-12-31
covers:
  - admin:/payouts
  - admin:/payouts/[payoutId]
sources:
  - apps/admin/messages/en.json#payouts
  - apps/admin/src/payouts/payouts-list.tsx
  - apps/admin/src/payouts/payout-detail.tsx
  - apps/admin/src/payouts/approve-dialog.tsx
  - apps/admin/src/payouts/funding-notice.tsx
---

A payout is one transfer of money to a seller for the orders that are due. Most payouts go out by themselves on the seller's payout days. Some wait for an admin. This page shows all of them.

- <i class="i-receipt"></i> **Where:** in the menu of the admin panel, under **Accounting**, select **Payouts**. The number beside the name counts the payouts that wait for approval.
- <i class="i-users"></i> **Who can use it:** admins whose role has `commission-payouts.payout.view`. Approving needs `commission-payouts.payout.approve`.

## What the states mean

| State | Meaning | What you do |
| --- | --- | --- |
| **Planned** | It is made and goes out soon | Nothing |
| **Awaiting approval** | An admin has to approve it | [Approve it](#approve-a-payout), or hold it |
| **Queued** | A later part of a large payout | Nothing. It follows the part before it |
| **Sending**, **Sent** | Stripe has the transfer | Nothing |
| **Paid** | The money is on the seller's Stripe account | Nothing |
| **Failed**, **Not sent** | The money did not go | Open it and read **Outcome** |
| **Cancelled** | It was stopped before sending | Open it and read **Outcome**. Most are planned again |
| **Settled against debt** | The seller owed as much as the orders gave, so nothing is sent | Nothing |

## Approve a payout

A payout waits when it is the seller's first one, when the seller's terms ask for approval, or when it is above the limit per transfer.

1. Open the **Awaiting approval** tab. In the **Actions** menu of the row, select **Approve…**.
2. Check the store, **Why it waits**, whether the seller account is ready, when the bank account last changed, and the amount.
3. If one order alone is above the limit per transfer, the window asks what you checked. Look at the order and its delivery first, then choose.
4. Type the ID that the window shows. Then select the button **Approve** with the amount.
5. Enter your two-step code.

:::caution[This sends money]
The transfer goes out shortly after your approval. **You cannot take it back.** Your approval is for exactly this amount. If the amount changes first, it is refused and you check again.
:::

An approval lasts until the seller's next payout day, but at least 24 hours. If the payout is not sent by then, it is planned again and needs a new approval.

### A payout in parts

A payout above the limit per transfer goes in parts, one after the other, the oldest orders first. You approve the total once, on part 1. An order is never split.

## Look into one payout

Select the payout. The page shows:

- <i class="i-receipt"></i> **Summary:** what the orders gave, what was kept against a debt, and the transfer.
- <i class="i-clipboard"></i> **Orders in this payout:** the sales, delivery, commission, refunds and net of each order. **Commission rate** is the rate that was stored when the customer paid, not today's.
- <i class="i-clock"></i> **History:** each step with its time, and who approved it.

**Download statement** saves one file with every order and the totals. It is not a tax invoice. For the invoice, see [Tax invoices for the commission](/admin/accounting/commission-invoices/).

## Stop the payouts of a seller

In the **Actions** menu of a row, select **Hold payouts…**, choose a reason, type the ID and enter your two-step code. All payouts of this seller stop until an admin releases the hold. The seller sees only that the money is on hold.

To hold one order only, use the card **Payout holds** on the page of the seller. To see and release holds, open [Held money](/admin/accounting/held-money/).

## When Stripe has too little money

A notice at the top says how many payouts wait for money in Stripe, and how much. They go out by themselves, the longest waiting first, once the balance covers them. The platform looks again within 15 minutes.

The notice also says how much more must be available before all of them can go. Often this money is already on its way: it is the part that is not yet available. If that is not enough, add money to the Stripe balance.

A payout that you approved above the limit per transfer does not hold up the others, so smaller payouts can go before it. The notice names it, with a link. To be sure that it goes, add the amount that the notice gives.

## Example

The first payout of a new bakery is $312.40. Sara opens **Approve…**. The window says that this is the seller's first payout, the seller account is **Ready**, and there is no change of the bank account on record. The orders look right, so she types the ID, approves $312.40 and enters her code. The state changes to **Sending**, and soon to **Paid**.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| "The amount changed. Close and review again." | A refund or a new order changed the total | Close the window and open it again |
| "The seller account is not ready, so this payout cannot be sent." | Stripe still asks the seller for something | See [Check a seller's Stripe account](/admin/accounting/seller-accounts/) |
| "You may not send a transfer above the limit." | This needs a permission of its own | Ask an admin who has it |
| **Not enough money in Stripe** | The balance was too low | Nothing. The payout is made again |
| "The transfer arrived after this payout was stopped" | Stripe sent it after all | Do not reverse it in Stripe. The platform takes it off the seller's next payouts. If the notice says that the payout account changed, find out who got the money first |
| "There has been no new check since then." | The balance is not being read | Tell the technical team |
