---
title: See held money and what to do about it
description: Find the money that waits on its way to a seller, see why it waits, release a hold or remind the seller.
reviewed: 2026-12-31
covers:
  - admin:/held-money
sources:
  - apps/admin/messages/en.json#held-money
  - apps/admin/src/held-money/held-money-list.tsx
  - apps/admin/src/held-money/held-money-table.tsx
  - apps/api/src/modules/commission-payouts/domain/held-money.ts
  - apps/api/src/modules/commission-payouts/application/held-money-flow.ts
---

Some money of a seller cannot be paid out yet. A payment may be disputed, or the seller has not finished the Stripe account. This page shows all of it in one list: how much, why, since when, and what to do.

- <i class="i-lock"></i> **Where:** in the menu of the admin panel, under **Accounting**, select **Held money**. The number beside the name counts the active holds.
- <i class="i-users"></i> **Who can use it:** admins whose role has `commission-payouts.settlement.view`. Releasing and reminding each need a permission of their own, see [Who can do what](#who-can-do-what).

## The two kinds of rows

| Tab | Shows |
| --- | --- |
| **All** | Everything |
| **Held** | Holds. A hold stops one order or a whole seller. An admin or the system placed it |
| **Blocked** | Sellers the last payout run could not pay, for example because the Stripe account is not ready |
| **Over 14 days** | Everything that has waited longer than 14 days |

The oldest money is on top. **Money held** above the list is the total of all rows that match, also those on other pages. Each order is counted once. When two holds stop the same order, one row has the amount and says **Also stopped by another hold**. The other shows $0.00 and says **Counted in another row**.

The amount of a blocked seller is what is due now. The amount of a hold over a whole seller also has the orders that are not delivered yet. In both, what the seller owes Mondapac is taken off first, and what Mondapac owes the seller for an earlier order is added.

A blocked seller leaves the list after the next payout run that can pay. Until then, the row may say **Ready now. Waits for the next payout run.**

## What to do for each reason

| Why | What to do |
| --- | --- |
| **Account not ready** | Remind the seller, unless Stripe is still checking. If Stripe rejected the account or it is closed, open the seller account |
| **Store time zone missing** | Open the seller and add the store address, so we know when their payout day starts |
| **Below the minimum** | Nothing. It is paid when it reaches the minimum the row shows |
| **Payouts paused** | Open the seller and look at the payout settings |
| **Two-step sign-in needed** | The store owner must turn on two-step sign-in in the seller panel |
| **Business number being checked** | Open the seller and check that the business number is right. The next answer of the business register ends it. A check by hand does not count |
| **Payout account change under review** | A change was reported with [This wasn't me](/admin/accounting/seller-accounts/). Open the seller account and settle the report |
| **Bank change waiting period** | Nothing. It ends on the date in the row |
| **Payment disputed** | Open the dispute. The hold ends with the dispute |
| **Refund in progress** | Nothing, or open the order. The hold ends with the refund |
| **Admin review** | Finish your review, then release the hold. The system places one too, when a [seller has no payout account](/admin/sellers/sellers-without-a-payout-account/) for a long time. That is off by default. It also places one when a payout account change was reported with [This wasn't me](/admin/accounting/seller-accounts/): settle the report there first. You release both in the same way |
| **Bank change** | Release it if an admin placed it. If the system placed it, it ends by itself |
| **Seller suspended** | Open the seller. This hold never ends by itself |

## Release a hold

1. Open the **Actions** menu of the row and select **Release hold…**. The menu shows it only for a hold you may release.
2. Choose a reason, and type the short hold ID the window shows.
   The window also says whose money it is and how much.
3. Select **Release hold** and enter your two-step code.

The money can go out in the first payout run after it is due. A release cannot be undone, but you can place a new hold on the page of the seller. There is no release for many rows at once.

## Remind a seller

1. Open the **Actions** menu of a row with **Account not ready** and select **Remind seller**.
2. A message says that the reminder was requested.

The store owner gets one email. It says that the payout account is not finished and has a button to the seller panel. It names no amount and no bank details. A seller gets at most one reminder a day, whichever admin asks.

## Find a row

Type part of the store name, a full order number or a full seller ID in the search box. **Filter** narrows the list by reason, by what the hold covers, by date and by amount. To keep a filter as a tab, see [Save a filter in the accounting lists](/admin/accounting/saved-filters/).

To get a file, tick rows, or select all that match, and choose **Bulk action**, then **Export**.

## Who can do what

| To do this | The role needs |
| --- | --- |
| Open the page and export | `commission-payouts.settlement.view` |
| Release a hold | `commission-payouts.payout-hold.release` |
| See the state of the Stripe account | `payments.connected-account.view` |
| Remind a seller | `payments.connected-account.view` and `payments.connected-account.follow-up` |
| See order numbers and search by them | `ordering.order.view` |

## Example

Omar's store has $420.00 from orders that were due last week, but the Stripe account asks for one more document. Sara opens **Held money** and selects **Blocked**. The row says **Account not ready** and **Remind the seller**. She selects **Remind seller**. The row now says **Reminded today**. Omar finishes the account that evening, and the next payout run pays the $420.00.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| "Stripe is checking this account. The seller has nothing to do now." | The seller has given everything Stripe asked for | Wait. Stripe tells us the result |
| "This hold was already released. The list is shown again." | Another admin was faster | Nothing |
| A row has an ID in place of an order number | Your role may not see orders | Ask a Platform Administrator |
| "The search matched too many stores" | The name is too common | Type more of the store name |
| "Held money could not be loaded." | The list could not be read | Select **Try again** |
