---
title: See what waits in accounting
description: The numbers beside Payouts, Held money, Disputes, Money checks, Stripe events and Store credit in the menu, and the links that open the right list.
reviewed: 2026-12-27
sources:
  - apps/admin/messages/en.json#inbox-badges
  - apps/admin/src/inbox-badges/inbox-badges.ts
  - apps/admin/src/work-queue/queues.ts
  - apps/admin/src/disputes/types.ts
---

You do not have to open each accounting page to know whether there is work. The menu shows a number beside the pages where something waits for an admin.

- <i class="i-layout"></i> **Where:** in the menu of the admin panel, under **Accounting**. While the group is closed, the group shows the total.
- <i class="i-users"></i> **Who can use it:** every admin who can see the page. You see no number for a page your role cannot open.

## What each number counts

| Page | What the number counts | Red when |
| --- | --- | --- |
| **Payouts** | Payouts that wait for approval | One has waited longer than the limit of the work queue |
| **Held money** | Active holds. A blocked seller is not counted | One is older than the limit of the work queue |
| **Disputes** | Disputes with a reply due within 24 hours, and those past their deadline | A deadline has passed |
| **Money checks** | Differences that nobody has closed yet, see [Check that the money agrees](/admin/accounting/money-checks/) | One has waited longer than the limit of the work queue |
| **Stripe events** | Events that failed in the last 7 days, those that wait for more than an hour, and refused card payments that nobody has reviewed, see [Run a failed Stripe event again](/admin/accounting/stripe-events/) | One has waited longer than the limit of the work queue |
| **Store credit** | Credit requests that wait for a second admin | One has waited longer than the limit of the work queue |

**Seller accounts** has no number: a restricted account waits for the seller, not for you.

The numbers are read again every minute, and when you come back to the tab. No number means that nothing waits, or that the count could not be read just now.

## From the work queue to the right list

The rows of **Work queue** open the list with the same cases they count:

- **Disputes with a reply due within 24 hours** opens **Disputes** on **Needs response** with the filter for the deadline on. Remove the filter to see every dispute that needs a reply.
- **Seller accounts restricted** opens **Seller accounts** on **Restricted**.
- **Stripe events not applied** opens **Stripe events** on **Needs attention**.
- **Active payout holds** opens **Held money** on **Held**.
- **Payouts waiting for approval** opens **Payouts** on **Awaiting approval**.

## Open a dispute in Stripe

Evidence is sent in Stripe. Open the dispute and select **Open in Stripe Dashboard**. The link opens the live or the test side of Stripe, whichever this platform runs on. You need to be signed in to Stripe.

## Example

On Monday morning Sara sees **2** beside **Disputes** and nothing beside **Payouts**. She selects **Work queue**, opens the disputes that are due within 24 hours and sends the evidence for both in Stripe.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| The number beside **Disputes** is lower than the number on the tab **Needs response** | The menu counts only the disputes due within 24 hours | Nothing. The tab shows all of them |
| The number stays after you approved a payout | It is read once a minute | Wait a minute |
| Stripe says that the dispute does not exist | You are signed in to another Stripe account | Switch to the Mondapac account in Stripe |
