---
title: Customer wallet settings
description: Switch store credit on or off for a Market, and change its limits and times.
reviewed: 2026-12-30
offByDefault:
  switch: The customer wallet, and paying with store credit
  where: Settings, Customer wallet. Paying with it also needs wallet.spendAtCheckout.enabled in config/markets/AU.json
  before:
    - Paying with store credit was tried from start to end
    - The confirmation code for store credit is on (identity.creditConfirmation.enabled in the Market file)
    - The email to a buyer about credit that is taken back exists
covers:
  - admin:/settings/wallet
sources:
  - apps/admin/messages/en.json#wallet.settings
  - apps/admin/messages/en.json#wallet.limits
  - apps/admin/messages/en.json#limits
  - apps/admin/src/wallet/settings-form.tsx
  - apps/admin/src/limits/use-limits.tsx
  - apps/api/src/modules/wallet/domain/wallet-limits.ts
  - apps/api/src/platform/dated-limits/limit.ts
---

This page controls store credit for every customer of a Market. You choose here whether customers can use the wallet, and you change the numbers behind it, such as the most credit one customer can hold.

- <i class="i-layout"></i> **Where:** in the menu of the admin panel, open **Settings**, then **Customer wallet**.
- <i class="i-users"></i> **Who can use it:** admins whose role can see the wallet settings. Platform Administrators can change the limits and times, see [Who can do what](#who-can-do-what).

## Change the state of the wallet

| State | What it means |
| --- | --- |
| **Off** | Customers have no wallet. Possible only before any credit has moved |
| **Active** | Customers can see and use their credit, and admins can give more |
| **Paused** | Customers see their balance but cannot spend it, and no new credit is given |
| **Frozen** | Like Paused, for a security or legal problem |

1. Under **Danger zone**, choose the **New state**. For Paused and Frozen, choose a reason too. For the others, write a note for the reviewer.
2. Select **Review change**. For Off, Paused and Frozen, confirm in the window that opens; Active goes straight to the code.
3. Enter the code from your authenticator app.

## Change a limit or a time

1. In the table **Limits and times**, select **Change** in the row.
2. Write the new value. The window says from when it will count.
3. Write the reason. Other admins see it in the history.
4. Select the button (**Change now**, **Schedule change** or **Ask for approval**) and enter your two-step code. The code works for this one change only.

| Setting | First value in Australia | Lowest and highest | When a change starts |
| --- | --- | --- | --- |
| **Most credit one customer can hold** | $500 | $0.01 to $2,000 | Higher: after 72 hours. Lower: at once |
| **Promotional credit lasts** | 12 months | 3 to 60 months | After 72 hours |
| **Most credit an admin gives alone, each time** | $50 | $0 to $500 | Higher: 72 hours after a second admin approves it. Lower: at once |
| **Most credit an admin gives alone, each day** | $500 | $0 to $2,000 | Higher: 72 hours after a second admin approves it. Lower: at once |
| **Time to decide a credit request** | 7 days | 1 to 30 days | At once |
| **Show credit as expiring soon** | 30 days | 1 to 90 days | At once |
| **Confirm spending above** | $200 | $0 to $1,000 | Higher: after 72 hours. Lower: at once |

The two limits on what an admin gives alone also decide when [settling the credit of a customer](/admin/accounting/store-credit/#settle-credit-before-an-account-is-deleted) or [taking back a wrong credit](/admin/accounting/store-credit/#take-back-a-wrong-credit) needs a second admin.

A change never touches the past. Credit that a customer already has keeps its end date, and a customer who holds more than a new, lower limit keeps it all. **Confirm spending above** has an effect only where customers can pay with store credit.

## Approve or cancel a change

While a change waits, its row shows it under **Next change**, and **View** opens it.

- **To approve:** another Platform Administrator selects **View**, reads the values and the reason, selects **Approve** and enters a code. You cannot approve a change you asked for. An admin counts 3 days after getting the role, with two-step codes switched on.
- **To cancel:** any admin who can change these selects **View**, then **Cancel this change**, writes a reason and enters a code. This works until one minute before the start.

A setting has one waiting change at a time. To choose another value, cancel the waiting one first.

All admins who can see this page get a notification when a change is asked for, scheduled, cancelled or starts. The one about a start can come about 10 minutes later; the new value counts from the exact time. **View history** shows the latest 100 changes: who, the value before and after, the reason, and who approved or cancelled it.

## Who can do what

| To do this | The role needs |
| --- | --- |
| Open the page and the history | `wallet.settings.view` |
| Change the state of the wallet | `wallet.settings.manage` |
| Change, approve or cancel a limit or a time | `wallet.limits.manage`. Platform Administrators have it, and so does a custom role they give it to. Only Platform Administrators count for a second approval |

Nobody can change a limit while signed in as a seller.

## Example

Before Christmas, Sara wants admins to give up to $75 without help. She selects **Change** in the row **Most credit an admin gives alone, each time**, writes 75 and a reason, selects **Ask for approval** and enters her code. Omar gets a notification, opens **View**, reads her reason and approves it. 72 hours later the new limit counts, and all admins get a notification.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| "This change needs a second admin, and fewer than two Platform Administrators count." | Nobody could approve it | Give a second person the role, let them switch on two-step codes, and wait 3 days |
| "Another admin changed this meanwhile." | Someone was faster | Select **Load again** and look at the row |
| "This change has started, or starts within a minute" | It is too late to cancel | Make a new change back to the old value |
| "The limits and times could not be loaded." | The values could not be read. The page never shows a guess | Select **Load again** |
