---
title: Customers
description: Find a buyer, read the account, and help with sign-in, email, store credit or a deletion.
reviewed: 2026-12-30
sidebar:
  order: 1
covers:
  - admin:/customers
  - admin:/customers/[accountId]
sources:
  - apps/admin/messages/en.json#customers.list
  - apps/admin/messages/en.json#customers.page
  - apps/admin/messages/en.json#customers.security
  - apps/admin/messages/en.json#customers.disable
  - apps/admin/messages/en.json#account-deletion.buyer
---

Every buyer account of the market. When a buyer calls or writes, find the account here first.

- <i class="i-users"></i> **Where:** in the menu, under **Customers**, select **Customers**.
- <i class="i-users"></i> **Who can use it:** admins who can see customers. Each action, such as a new email or a sign-out, needs a permission of its own.

![The Customers list with the tabs New, Active, Inactive, Never ordered, Disabled and Pending deletion](../../../../assets/admin/daily/customers.webp)

:::caution[These are real people]
Open an account only when your work needs it. Some details are hidden until you ask for them, and each look is recorded with your name.
:::

## Find a customer

1. Type a name or an email in the search box.
2. If the buyer knows only the order, select **Filter**, **Order number**, and type it.
3. Select the name.

**Active** means that the buyer ordered in the last 90 days. **New** means that the account is at most 30 days old. In **Filter** you also find buyers by group, club level, wallet balance or the store they follow.

## The page of a customer

![The page of a customer with the tabs Overview, Orders, Money and Account and security](../../../../assets/admin/daily/customer.webp)

- <i class="i-user"></i> **Overview**: orders, money spent, refunds, wallet and points, groups, and the notes of your team.
- <i class="i-receipt"></i> **Orders**: all orders of this buyer.
- <i class="i-wallet"></i> **Money**: payments, refunds, disputes, wallet history and used promotions.
- <i class="i-shield-check"></i> **Account & security**: devices, recent sign-ins, addresses, and what the buyer agreed to.
- <i class="i-tag"></i> **Shopping** and <i class="i-star"></i> **Reviews**: saved items, stores the buyer follows, and reviews.

## Help with the account

You find these at the top of the page, some of them under **More actions**.

| The buyer says | You select | What happens |
| --- | --- | --- |
| "I cannot sign in" | **Send password reset…** | The buyer gets an email with a link. The old password works until the link is used |
| "Somebody uses my account" | **Sign out everywhere…** | All devices are signed out now. Send a password reset too |
| "I have a new email" | **Edit email…** | First be sure who it is. You type your two-step code. A link goes to the new address, and a notice to the old one. The old one stays until the buyer opens the link and types the password of the account. Then all devices are signed out |
| "My name is wrong" | **Edit…** | The name changes in the panel and in emails |
| "The delivery was late, and I am unhappy" | **Give store credit** | You choose an amount and a reason. See [Store credit](/admin/accounting/store-credit/) |
| "Delete my account" | **Delete account…** | See [Deletion requests](/admin/customers/deletion-requests/) |

Never ask for a password or a code, and never write one into a note.

:::caution[First be sure who it is]
Before you change, send, delete or tell anything about an account, ask the buyer to write from the email address of the account. If that is not possible, call a phone number that has been in the account for a long time, not the number that called you. An order number, a name, or the date and store of an order are not enough: they stand on the parcel and in emails. If you are not sure, change nothing and ask a colleague.
:::

## Write a note

Under **Notes**, select **Add note…**. The buyer and the stores never see it. A note cannot be changed or removed later, so write facts only.

## Stop an account

1. In the list, open the <i class="i-more-horizontal"></i> menu of the row and select **Disable account…**.
2. Read the window and select **Disable account**.

The buyer is signed out everywhere and cannot sign in. Orders that are already on their way go on. With **Enable account…** you undo it.

## Save a list as a file

Tick customers, open **Bulk action** and choose the export. You type your two-step code, and the export is recorded. Such a file is personal data: use it for one purpose, then delete it.

## Example

Yusuf calls. He has a new job and will soon lose the email address of his old one. You find him by an order number, but that does not prove who he is. You ask him to write from the old address while he still has it. His email arrives. You select **Edit email…**, type the new address and your two-step code. He opens the link in the new mailbox and confirms with his password. The banner "Waiting for … to confirm" disappears, and he signs in again with the new address.

## If something goes wrong

| You see | Why | What to do |
| --- | --- | --- |
| "No customer in this market has this account. It may have been deleted." | The account is gone, or the link is of another market | Search again |
| "This account is disabled or its email is not verified, so no mail can be sent." | The state of the account | Enable it, or ask the buyer to confirm the email first |
| "Set up two-step verification on your profile to export customers." | You have no two-step sign-in yet | Ask an admin who manages **Roles & permissions** to send you a reset link |
| "Too many customers match the club, wallet or points filter." | The filter is too wide | Choose another filter |
