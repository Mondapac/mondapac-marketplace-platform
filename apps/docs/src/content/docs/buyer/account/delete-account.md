---
title: Delete your account
description: Ask us to delete your account, know what stays, and change your mind in time.
reviewed: 2026-12-30
sidebar:
  order: 9
covers:
  - web:/account/delete
offByDefault:
  switch: Allow buyers to delete their account
  where: Admin panel, Settings, Account deletion
  before:
    - The owner has decided to open it to buyers
    - The emails about the request and its end are sent
    - The buyer confirms the request with a code
    - Logging in or choosing a new password cancels an open request, or the owner accepts that it does not
    - Saved items, carts, notifications and assistant chats are deleted too, or this page and the Privacy policy say that they stay
sources:
  - apps/web/messages/en.json#account.delete
  - apps/web/src/account/account-deletion.tsx
---

You can close your account yourself. It is not deleted at once: you have some time to change your mind. If you do not see **Delete account** in your settings, write to support and ask us to close it.

- <i class="i-lock"></i> **Where:** in your account, open **Settings**, then **Delete account** under **Privacy and data**.
- <i class="i-users"></i> **Who can use it:** you, when you are logged in and have no open order, no refund that waits and no store credit.

![The page Delete account with what is removed, what stays and the button Delete my account](../../../../assets/buyer/delete-account.webp)

## What is removed and what stays

| Removed | Kept |
| --- | --- |
| Your name, email address and phone number | Orders and tax invoices, for as long as the law asks. They are no longer linked to you |
| Your saved addresses, also on past orders | Your reviews and ratings. They show "Former customer" |
| Your food preferences and the stores you follow | Chats with the shopping assistant and items you saved for later, until their normal time is over |
| Your points and coupons. They end and cannot come back | A coded mark of your email address for a limited time, so that a first order discount is not given twice. It does not show the address |

The page in the shop also lists "Your saved items" as removed. For now they stay until their normal time is over.

## Delete it

1. Read what is removed and what stays.
2. Tick **I understand this can't be undone.**
3. Select **Delete my account**.

Your other devices are logged out. The page then shows the day on which the account is deleted, for example in 30 days.

## Change your mind

Until that day, open the same page and select **Cancel deletion**. Your account stays as it was. **Logging in alone does not cancel it.** If you have an open order, a refund or store credit on that day, the deletion waits until it is settled, and you can still cancel it. After the deletion nobody can bring it back.

## Example

Sara moves to another country and asks for the deletion on 1 March. The page shows the day. A week later she wants to order a gift for a friend, so she logs in, opens the page and selects **Cancel deletion**.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| "You can't delete your account while you have an open order, refund or wallet balance." | Something is not finished | Look at your orders. Wait until they are delivered and refunds are paid |
| "You still have store credit." | The credit would be lost | Use it for an order first, or contact us |
| "It can't be cancelled." | The deletion has already started | Nothing. You can make a new account later |
