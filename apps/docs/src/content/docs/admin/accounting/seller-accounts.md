---
title: Check a seller's Stripe account
description: See which sellers can receive money, read an account at Stripe again, and remind a seller who has not finished.
reviewed: 2026-12-31
covers:
  - admin:/payout-accounts
  - admin:/payout-accounts/[sellerId]
sources:
  - apps/admin/messages/en.json#payments
  - apps/admin/src/payments/accounts-list.tsx
  - apps/admin/src/payments/account-detail.tsx
  - apps/admin/src/payments/change-report.tsx
  - apps/admin/src/payments/close-account.tsx
  - apps/api/src/modules/payments/application/account-close-flow.ts
  - apps/api/src/modules/payments/application/account-report-flow.ts
  - apps/api/src/modules/payments/domain/account-follow-up.ts
  - apps/api/src/modules/payments/application/account-follow-up-flow.ts
---

We pay every seller through an account of their own at Stripe. The seller opens it in the seller panel, under **Payout account**. This page shows which accounts are ready and which still need something.

- <i class="i-wallet"></i> **Where:** in the menu of the admin panel, under **Accounting**, select **Seller accounts**.
- <i class="i-users"></i> **Who can use it:** admins whose role has `payments.connected-account.view`. **Check now** and **Remind seller** also need `payments.connected-account.follow-up`. The steps of a "This wasn't me" need `payments.payout-account-report.manage` and a two-step code. **Close account** needs `payments.connected-account.close` and a two-step code.

Bank details stay at Stripe. Mondapac never sees them, so they are not on this page.

## What the status means

| Status | What it means |
| --- | --- |
| **Not started** | The seller has not opened an account yet |
| **Pending** | The account exists, but is not finished or Stripe is still checking it |
| **Enabled** | The account works |
| **Restricted** | Stripe needs something before it pays again |
| **Rejected** | Stripe refused the account |
| **Closed** | The account is closed at Stripe. The **Rejected** view lists it too |

**Details due** is how many things Stripe still wants from the seller. **Payouts paused** and **Waiting until** show the waiting time after a change of bank account.

## Check an account now

Stripe tells us about changes by itself. If a seller says that everything is done and the page still shows the old state, read the account again:

1. Open the **Actions** menu of the seller and select **Check now**. The page of the account has the same button.
2. The page shows what Stripe answers at that moment.

If somebody checked the same account a moment ago, you see that result. A check changes nothing at Stripe. If it finds a new bank account, the usual waiting time for a bank change starts. If the account was closed at Stripe, the page says so.

## Remind a seller

**Remind seller** is there when the seller still has something to do. It sends one email to the store owner, at most once a day. The email says that the payout account is not finished and has a button to the seller panel.

## When a seller says "This wasn't me"

The store owner gets an email about every change of the payout account, and when the account is closed. In the seller panel the owner can answer **This wasn't me**. You then get a notice, and the page of the account shows **Reported: "This wasn't me"**.

From that moment Mondapac sends the seller no money. If the change is less than 14 days old, payouts at Stripe also stop until 14 days after the change. The payouts of the seller get a hold of the kind **Admin review**.

**Report it for the seller.** Use this when the owner calls you and cannot use the seller panel, or when somebody else may be using it. Make sure that you speak with the owner. Next to the change, select **Report for the seller** and enter your code. The seller panel cannot take this report back. You can do this also when the seller panel already reported the change.

**Settle a report.** There are two ways, each with a two-step code:

| Step | When you can use it |
| --- | --- |
| **Settle: the change was the owner's** | The owner took the report back in the seller panel with **It was me**. Contact the owner in another way first, for example by phone |
| **Settle: the account is closed** | The payout account is closed at Stripe. You can close it on this page, see below |

A report that you made for the seller ends only with a closed account.

To settle does not release the hold. When you are sure, release it in [Held money](/admin/accounting/held-money/).

:::caution[After 14 days]
The stop at Stripe ends 14 days after the change, also when the report is still open. You get a notice two days before, and one on the day. Settle the report or close the account before then. Money that is already in the Stripe account can then go to the bank. Mondapac still sends nothing.
:::

If the report comes more than 14 days after the change, Stripe is not stopped at all. You get a notice that says so. Act at once.

## Close an account

Close an account when somebody else may control it, or when the seller needs a new one. This is final: Stripe cannot open it again.

1. Open the account and go to **Close this account at Stripe**.
2. Select **Close account** and read what happens. Select **Close account** again and enter your two-step code.
3. The page says **Closed at Stripe on** and the date. The store owner gets an email.

Stripe closes only an empty account. If there is money in it, or a payment is on its way, nothing is closed. Look at the account in Stripe first. If somebody else controls it, take the money back there by reversing our transfers.

**The new account.** If a "This wasn't me" is open, settle it with **Settle: the account is closed**. After that, the owner can connect a new payout account in the seller panel. Its first bank account starts a waiting time again, and the owner gets an email about it. The hold on the payouts stays until you release it.

**A report about an earlier account.** A change of a closed account can still be reported after a new account was connected. You can settle that report, because the old account is closed. First ask the store owner by phone if they connected the new account themselves. If not, use **Report for the seller** on **New payout account connected**, too: somebody else may control the seller panel.

## Go to the seller's other pages

The **Actions** menu, and the links on the page of an account, open the seller, the payouts of this seller and the [held money](/admin/accounting/held-money/) of this seller. You see a link only when your role may open that page.

## Example

Lina writes that she gave Stripe her last document. Sara searches "Lina", opens the **Actions** menu and selects **Check now**. The status changes from **Restricted** to **Enabled**, so the next payout run can pay Lina.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| "Stripe could not be reached. Nothing changed. Try again." | Stripe did not answer | Try again in a few minutes |
| "… its bank account could not be compared with the last one." | Stripe shows no bank account, or the comparison did not work | Look at the account in Stripe. If it has a bank account, tell the developers |
| "This seller was already reminded today." | An admin sent the reminder of today | Try again tomorrow, or write to the seller yourself |
| "Too many tries. Wait a while and try again." | There is a limit on checks and reminders in an hour | Wait an hour |
| "The store owner has not taken the report back in the seller panel, so it cannot be settled this way." | Only the owner can say that the change was theirs | Ask the owner to select **It was me** in the seller panel |
| "The payout account is not closed at Stripe yet. Close it on this page first. If you closed it in Stripe, use Check now." | Our copy may be old, or the account is still open | Use **Close account**, or **Check now** if it was closed in Stripe |
| "There is still money in this account, or a payment on its way. Nothing was closed." | Stripe closes only an empty account | Look at the account in Stripe. Try again when it is empty |
| "Stripe gave no clear answer." | Stripe did not answer, or the account may be closed all the same | Select **Check now**. If the account is still open, close it again |
| "This account was rejected or closed. A reminder cannot fix that. Open the account to see what to do." | Stripe will not work with this account, or it is closed | Open the account. If it is closed, the store owner can connect a new one. If not, talk to the seller and to Stripe |
