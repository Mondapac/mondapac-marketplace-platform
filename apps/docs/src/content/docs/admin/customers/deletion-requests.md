---
title: Deletion requests
description: Follow the accounts that are waiting to be deleted, cancel one in time, or start one for a buyer.
reviewed: 2026-12-30
sidebar:
  order: 3
covers:
  - admin:/customers/deletion-requests
sources:
  - apps/admin/messages/en.json#account-deletion.requests
  - apps/admin/messages/en.json#account-deletion.buyer
  - apps/admin/messages/en.json#account-deletion.list
---

A buyer may ask that the account is deleted. The request waits for some days first, so that a mistake can be undone. Then the platform deletes the account by itself.

- <i class="i-trash"></i> **Where:** in the menu, under **Customers**, select **Deletion requests**.
- <i class="i-users"></i> **Who can use it:** admins who can see deletion requests. Starting and cancelling need a permission of their own.

![The list of deletion requests with the day on which each account is deleted](../../../../assets/admin/daily/deletion-requests.webp)

- <i class="i-clock"></i> **Waiting**: can still be cancelled. **Deletes on** is the day.
- <i class="i-zap"></i> **In progress**: the deletion runs now. Nobody can stop it.
- <i class="i-x"></i> **Cancelled**: the account was kept.
- <i class="i-check"></i> **Deleted**: done.

How long a request waits is set by Mondapac in **Settings**, **Account deletion**. There you also decide whether buyers can ask for it themselves.

## Delete an account for a buyer

Do this only when the buyer asked for it in writing from the email address of the account. If the request came another way, first check who it is: see [Customers](/admin/customers/customers/#help-with-the-account).

1. Open the customer and select **More actions**, then **Delete account…**.
2. Type the number of the **Support ticket** and a **Reason**. Do not write personal details.
3. Tick "I understand this can't be undone after … days."
4. Select **Delete account** and type your two-step code.
5. If something is in the way, the page says "Can't delete yet:" and names it: an open order, a refund that waits, or a wallet that is not empty. Solve it, then start again.

The buyer is signed out everywhere, and the waiting time begins.

## Cancel a request

On the page of the customer select **Cancel deletion request…**, or in the <i class="i-more-horizontal"></i> menu of the row **Cancel request…**. Write a reason and type your two-step code. The buyer is not told. The panel says "Deletion request cancelled. The account is kept." The buyer can cancel it too, until the deletion starts.

## Example

Mina writes from the email address of her account that she does not need it any more. You open her page and start the deletion. The page says "Can't delete yet: The wallet balance isn't zero." She has $6.50 of store credit. You ask her what to do with it. If it came from a refund, it is her own money: somebody has to pay it back outside this page, or she agrees in the ticket to give it up. A colleague with the permission then selects **Settle store credit…** and records which of the two it was. This sends no money and cannot be undone. See [Store credit](/admin/accounting/store-credit/). Then you start the deletion with the number of her ticket.

## If something goes wrong

| You see | Why | What to do |
| --- | --- | --- |
| "Can't delete yet:" with an open order | The goods are still on their way | Wait until it is delivered, or cancel it |
| "The account is being deleted now. The request can't be cancelled." | The waiting time is over | Tell the buyer to open a new account |
| "Enter a ticket reference such as SUP-1042." | The ticket has another form | Type it without spaces, for example SUP-1042 |
