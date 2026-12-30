---
title: Account deletion
description: Let buyers delete their own account and set how long a request waits.
reviewed: 2026-12-30
offByDefault:
  switch: Allow buyers to delete their account
  where: Settings, Account deletion
  before:
    - The owner has decided to open it to buyers
    - The emails about the request and its end are sent
    - The buyer confirms the request with a code
    - Logging in or choosing a new password cancels an open request, or the owner accepts that it does not
    - Saved items, carts, notifications and assistant chats are deleted too, or this page and the Privacy policy say that they stay
covers:
  - admin:/settings/account-deletion
sources:
  - apps/admin/messages/en.json#account-deletion
  - apps/admin/src/account-deletion/**
---

A buyer has the right to leave. Here you decide whether buyers can do it by themselves, and how long a request waits before the account is erased.

- <i class="i-lock"></i> **Where:** open **Settings**, then **Account deletion** under **Privacy & data**.
- <i class="i-users"></i> **Who can use it:** to see it, the role needs `customers.account-deletion-settings.view`. To change it, it needs `customers.account-deletion-settings.manage`. Every change asks for a two-step code.

![The Account deletion settings with the switch, the waiting period and the requests that wait](../../../../assets/admin/rest/account-deletion.webp)

## Turn it on or off

When **Allow buyers to delete their account** is on, buyers find **Delete account** in their account settings. When it is off, the option is hidden. Requests that already wait go on, and the buyer can still cancel them. Support can still delete an account from the page of the customer.

Enter a reason with each change. Buyers see the change within a minute.

## Set the waiting period

The waiting period protects a buyer who changes their mind, or whose account somebody else used. The buyer can cancel during this time. Signing in again does not cancel it: the buyer opens **Delete account** and selects **Cancel deletion**. A new period counts for new requests only.

**After the waiting period the account is erased. Nobody can bring it back.**

**Pending requests** says how many wait. **View list** opens them. An account with an open order, a refund that waits, or money in the wallet cannot be deleted yet.

## Example

The period is 14 days. Aisha asks for the deletion on 1 March and signs in again on 9 March, because she wants to order something. She opens **Delete account** and selects **Cancel deletion**, so her account stays.
