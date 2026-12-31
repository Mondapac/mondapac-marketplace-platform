---
title: Run a failed Stripe event again
description: Find the messages from Stripe that Mondapac could not apply, correct the cause and run them again safely.
reviewed: 2026-12-31
covers:
  - admin:/stripe-events
  - admin:/stripe-events/[eventId]
sources:
  - apps/admin/messages/en.json#stripe-events
  - apps/admin/src/stripe-events/event-detail.tsx
  - apps/admin/src/stripe-events/rerun-dialog.tsx
  - apps/admin/src/stripe-events/review-dialog.tsx
  - apps/admin/src/stripe-events/list/events-table.tsx
  - apps/api/src/modules/payments/application/admin-stripe-event-flow.ts
  - apps/api/src/modules/payments/application/apply-flow.ts
---

Stripe tells Mondapac what happens to money: a card was charged, a dispute was opened, a seller changed a bank account. Each message is an event, and we apply it within seconds. If that does not work, we try up to 12 times in about three and a half hours. Then the event is **Failed**, an alert is sent, and it waits for you on this page.

- <i class="i-zap"></i> **Where:** in the menu of the admin panel, under **Accounting**, select **Stripe events**. The number beside it is how many events need attention.
- <i class="i-users"></i> **Who can use it:** admins whose role can see Stripe events. Running one again needs a permission of its own and your two-step code. Marking a refused card payment as reviewed needs another permission.

## The tabs

| Tab | What it shows |
| --- | --- |
| **Needs attention** | Events that failed in the last 7 days, events that wait for more than an hour, and refused card payments that nobody has reviewed |
| **Failed** | Every event we gave up |
| **Waiting** | Events we have not applied yet. We still try them |
| **Refused** | Events that do not fit this market or our records. Nothing was changed, and they cannot be run again. An alert is sent for a refused card payment |
| **Already run again** | Every event that an admin ran again, whatever its state is now |

Events that were applied have no tab. To see one, search for its event ID (`evt_…`) and select **Open this event**. If an admin ran it again, it is also under **Already run again**. You can also read it in the Stripe Dashboard.

## Run an event again

1. Find the cause first. Open the event and copy the **Stripe ID** to look at the payment, dispute, transfer or account in the Stripe Dashboard.
2. Correct the cause.
3. Select **Run again**. In the list, it is **Run again…** in the **Actions** menu of the row.
4. Read what will happen, select **Run again** and enter your two-step code. The code runs this one event only.

The event goes back in the queue and gets up to 12 new tries. Reload the page after a minute to see the result. Under **Who ran it again** you see who did it and when.

## Review a refused card payment

A card payment is refused when what Stripe answered does not fit an order of this market. We changed nothing, but the buyer's money may be held or taken. So it stays under **Needs attention** until an admin has looked at it.

1. Open the event, copy the **Stripe ID** and find the payment in the Stripe Dashboard.
2. If the money is held or taken and the order is not confirmed, give it back there.
3. Select **Mark as reviewed**. In the list, it is **Mark as reviewed…** in the **Actions** menu of the row.
4. Write what you found and did, in up to 500 characters. Write nothing about the buyer. A note with a card number is refused.
5. Select **Mark as reviewed**.

This moves no money. The note, your name and the time stay on the page of the event and cannot be changed. The event leaves **Needs attention** and stays under **Refused**.

## Why nothing is charged twice

We do not repeat the old message. We read the state at Stripe now and do only what is still to be done. For a card payment:

| At Stripe now | What happens |
| --- | --- |
| The card holds the money, but it was not taken yet | The buyer is charged and the order is confirmed. If the order cannot be confirmed, the hold is released and the order is cancelled |
| The money was taken, and the order is not confirmed | The order is confirmed. The card is not charged again |
| The order is already confirmed | Nothing |
| All of the money went back: you refunded it, or the buyer won a dispute about all of it | The order is cancelled and its stock is free again |
| A part was given back, or there is a dispute that the bank has not decided or that we won | Nothing changes, and the event fails again. See below |
| Stripe does not answer | Nothing is changed. Try again later |

## When a paid order cannot be finished

Sometimes the money was taken, but the order cannot be confirmed any more, for example because it was cancelled in between. The event then fails again each time.

1. In the Stripe Dashboard, give **all** of the money back to the buyer.
2. Run the event again.

The order is cancelled and its stock is free again. If you give back only a part, the event keeps failing, because we cannot tell what the buyer should get.

## When nobody has to do anything

- **An event never arrived.** Ten minutes after checkout we ask Stripe about the payment ourselves, and then again and again, less and less often. The order is confirmed or cancelled as Stripe says.
- **An order is half finished.** We try to finish it by ourselves, also after its event has failed.
- **A payment of an order that is not confirmed is disputed.** We wait for the bank. If the buyer wins, the order is cancelled within about six hours. If we win, give **all** of the money back in the Stripe Dashboard, and the order is cancelled as well. If the bank gives us the money back after the order was cancelled, admins get a security alert: give it to the buyer in the Stripe Dashboard.

While such an order waits, the buyer cannot pay for the same products again, so that they never pay twice.

If an order still waits after many tries, admins get the notice **The payment of an order is not settled yet**. Open the order and look at its payment in the Stripe Dashboard.

## Events about a payout account

An event about a payout account can mean that the seller changed the bank account. Running it again can start the waiting time once more, and Stripe holds the seller's payouts until it ends. The window tells you this before you confirm.

## Search, filter and export

Search looks in the open tab only. Search by a full ID from Stripe: of the event (`evt_1Abc`), or of the payment, dispute, transfer or account it is about. Filter by what it is about and by the day it was received. Select rows and use **Bulk action** to export them. You can keep a filter as a tab, see [Saved filters](/admin/accounting/saved-filters/).

## If something is not right

| You see | What to do |
| --- | --- |
| **This event is no longer failed** | Another admin ran it again. The page shows the latest |
| **Stripe says that this payment does not belong to an order of this market** | Look at the payment in the Stripe Dashboard. Nothing was changed here |
| **Stripe did not answer, so nothing was changed** | Try again in a few minutes |
| A card payment is **Refused** | Look at the payment in the Stripe Dashboard. If the money is held or taken and the order is not confirmed, give it back there. Then mark the event as reviewed |
| **Another admin already reviewed this event** | Nothing. The page shows who, when and the note |
| There is no **Run again** button | The event is not failed, or your role cannot run events again |
| The same event failed again | The cause is still there. Read **When a paid order cannot be finished**, or tell support the event ID |
