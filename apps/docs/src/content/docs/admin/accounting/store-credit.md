---
title: Give store credit and approve requests
description: Put store credit in a customer's wallet, find a credit again, approve or reject requests, and settle what is left before an account is deleted.
reviewed: 2026-12-27
covers:
  - admin:/store-credit
  - admin:/store-credit/settlements
sources:
  - apps/admin/messages/en.json#wallet.credit
  - apps/admin/messages/en.json#wallet.list
  - apps/admin/messages/en.json#wallet.result
  - apps/admin/messages/en.json#wallet.settle
  - apps/admin/messages/en.json#wallet.settlements
  - apps/admin/src/wallet/give-credit-dialog.tsx
  - apps/admin/src/wallet/settle-credit-dialog.tsx
  - apps/admin/src/wallet/waiting-settlements.tsx
  - apps/admin/src/wallet/credit-requests-list.tsx
  - apps/api/src/modules/wallet/application/admin-credit-list-flow.ts
  - apps/api/src/modules/wallet/application/settle-credit-flow.ts
---

Store credit is money in a customer's wallet at Mondapac. You give it, for example, to make up for a late delivery. A large credit waits until a second admin approves it. One page shows both: every credit that was given, and every request that waits.

- <i class="i-receipt"></i> **Where:** in the menu of the admin panel, under **Accounting**, select **Store credit**.
- <i class="i-users"></i> **Who can use it:** admins whose role can see store credit. Giving and approving each need a permission of their own, see [Who can do what](#who-can-do-what).

## Give credit to a customer

1. Select **Give credit**.
2. Under **Customer**, search by name or email and choose the customer. You see the name, the email and the balance. If your role cannot see customers, type the full **Customer account ID** and select **Show balance**.
3. Write the **Amount**. The line below it says whether the credit is granted immediately or needs a second admin.
4. Choose the **Reason**. You can add a note. Only admins read it.
5. Select **Give credit** and enter your two-step code.

You can also start from a row of the list: open its **Actions** menu and select **Give credit…**. On the page of a customer, select **Give store credit**. The customer is then chosen already.

## What happens

| What you see | What it means |
| --- | --- |
| **Credit given** | The money is in the customer's wallet now |
| **Sent for approval** | Nothing is in the wallet yet. Another admin must approve the request. The message says why, and when the request expires |

Your own limits are in the window, next to the balance: how much one credit may be, and how much you gave today. A credit cannot be more than the wallet has room for.

A credit you gave cannot be undone, so check the name and the email first. The only way to empty a wallet is to [settle all of it](#settle-credit-before-an-account-is-deleted), with the customer's agreement.

## Approve or reject a request

1. Open the tab **Pending**.
2. Open the **Actions** menu of the request. **Details…** shows the note, who asked and why it needs a second admin.
3. To approve, select **Approve…**, type the request ID the window shows, select **Approve credit** and enter your two-step code. The money goes to the wallet at once.
4. To reject, select **Reject…**, choose a reason and select **Reject request**. No money moves.

You cannot decide a request you made yourself. A request that nobody decides in time expires, and the customer gets nothing.

## Settle credit before an account is deleted

An account cannot be deleted while its wallet holds store credit. The customer spends the credit first, or contacts support and you settle it with them. Settling removes **all** of the credit, for good.

1. Agree with the customer in the support ticket what happens to each part of the credit.
2. If there is credit from refunds and the customer wants it back, pay it back first, outside this page. Settling sends no money.
3. Open the customer's page. In the **More actions** menu, select **Settle store credit…**. The same button shows in the message that says why an account cannot be deleted.
4. Check the two amounts:
   - **Promotional credit** is credit Mondapac gave. The customer gives it up.
   - **Credit from refunds** is the customer's own money. Choose **I have paid it back to the customer** and write the **Payment reference**, or choose **The customer gives it up**. Then they lose that money.
5. Write the **Support ticket**, tick that the customer agreed, select **Settle** and enter your two-step code.

When the amount is above your limit, the button says **Ask to settle** and the window answers **Sent for approval**. Nothing is settled until a second admin approves it. Until then the credit stays in the wallet and the customer can still spend it. The limits are the two for [giving credit](/admin/settings/customer-wallet/): one for the credit from refunds, one for all you settle in a day. The window can also answer this when the amount is small, because your earlier settlements of the day count.

The customer sees **Store credit settled with you** in their activity. They also get an email with the amounts. A deletion that was waiting for the credit goes on by itself once its waiting period is over, but never within 24 hours of settling, so that the email still arrives. If your own attempt to delete the account was refused, start it again after settling. If the customer gets new credit before that, such as cashback, settle again.

Never write a card or bank account number, a name, a phone number or an email in the payment reference or the ticket field: both are kept after the account is deleted.

## Approve or reject a settlement

While a settlement waits, **Store credit** shows a message with the number and the link **See settlements**. The page **Settlements to approve** lists them, the oldest first.

1. Open the ticket and check that the customer agreed.
2. If the money was paid back, find the payment by its **Payment reference**. Check the amount, and that it went to this customer. Mondapac cannot check this for you.
3. To approve, open the **Actions** menu, select **Approve…**, type the settlement ID the window shows, select **Approve settlement** and enter your two-step code. The credit is removed at once, and the customer gets the email.
4. To reject, select **Reject…**, choose a reason, select **Reject settlement** and enter your code. The credit stays in the wallet. If the money was already paid back, the customer now has it twice, so tell the admin who asked.

You cannot decide a settlement you asked for. One that nobody decides in time expires, and the credit stays.

## Find a credit

| Tab | Shows |
| --- | --- |
| **Pending** | Requests that wait for a second admin |
| **Decided** | Requests that were approved, rejected or expired |
| **Granted at once** | Credits that needed no second admin |
| **All** | Everything |

Type part of the customer's name, the whole email address, or a full request or customer ID in the search box. **Filter** narrows the tab by reason, date and more. To keep a filter as a tab, see [Save a filter in the accounting lists](/admin/accounting/saved-filters/).

To get a file, tick rows, or select all that match, and choose **Bulk action**, then **Export**. The file has the IDs of the customers, not their names.

## Who can do what

| To do this | The role needs |
| --- | --- |
| Open the page | `wallet.credit.view` |
| See the names and emails in the list, and search by them | `identity.customer-account.view` |
| Find the customer by name in **Give credit**, and open the customer's page | `customers.customers.view` |
| Give credit | `wallet.credit.issue` |
| Approve and reject | `wallet.credit.approve` |
| Approve and reject a settlement | `wallet.credit.approve`, with `wallet.credit.view` |
| Settle the credit of a customer, on the customer's page | `wallet.credit.settle`, with `wallet.credit.view` and `customers.customers.view` |

Without the permission to give credit, the **Actions** menu has **Customer's balance…** instead. It shows the balance and changes nothing.

## Example

An order of Omar arrived two days late. Sara opens **Store credit**, selects **Give credit**, searches "Omar" and checks the email. She writes 15, chooses **Service recovery** and enters her code. The window says **Credit given**, and the credit is in the tab **Granted at once** with her name under **Requested by**.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| "The wallet is switched off for this Market." or "The wallet is paused" | Store credit is not active | An admin with the permission can change it in **Settings**, then **Customer wallet** |
| "We could not complete this. Nothing was issued if you see no confirmation" | The answer did not arrive | Do not reload the page. Select **Give credit** again with the same details, and it counts as the same request. If you did reload, look for the credit under **All** first |
| "This is more than the wallet can hold." | The balance would go over the limit of a wallet | Write a smaller amount |
| "Many customers match, so some requests may be missing." | The name is too common | Type more of the name, or the whole email address |
| "You cannot see customer names." | Your role may not see customer accounts | Search by ID, or ask a Platform Administrator |
| A customer shows as eight letters and numbers | Your role may not see names, or the name could not be loaded | Reload the page. The whole ID is in **Details…** |
| "Some credit is set aside for an order." | An open order holds part of the credit | Finish or cancel that order, then settle the rest |
| "The balance changed, so nothing was settled." | The customer got or used credit in the meantime | Check the new amounts with the customer. If you already paid money back, compare it with the new amount. Then confirm again |
| "The customer's balance changed after this was asked for" | The customer got or used credit while the settlement waited | Reject the settlement with the reason **Wrong details** and tell the admin who asked. They ask again with the new amounts |
| "This customer's account is disabled or gone, so nothing was settled." | The customer would not get the email about it | Reject the settlement, or enable the account first |
| "This payment reference was already used for another settlement." | One payment can be named only once | Check the reference in your payment service |
| "A settlement for this customer already waits for a second admin." | Somebody asked for it already | Open **See settlements** on the page **Store credit** |
| "This customer's wallet is not active" | The wallet was frozen or closed | Ask a Platform Administrator |
