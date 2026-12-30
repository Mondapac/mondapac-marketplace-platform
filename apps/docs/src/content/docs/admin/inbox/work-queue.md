---
title: Work queue
description: See every queue that waits for an admin, and start with the one that is late.
reviewed: 2026-12-30
sidebar:
  order: 1
covers:
  - admin:/work-queue
sources:
  - apps/admin/messages/en.json#work-queue
  - apps/admin/src/work-queue/queues.ts
---

A queue is a list of things only an admin can finish: applications to approve, payouts to check, orders a seller did not answer. The **Work queue** shows all your queues on one page, with how many items wait and since when.

- <i class="i-inbox"></i> **Where:** in the menu, under **Inbox**, select **Work queue**. The dashboard shows the most urgent ones under **Needs action**.
- <i class="i-users"></i> **Who can use it:** every admin who can work on at least one queue. You see only the queues of your role.

![The Work queue. Each line is a queue with its level, how many items wait, how many are overdue and since when](../../../../assets/admin/daily/work-queue.webp)

## Read a line

| Column | Meaning |
| --- | --- |
| **Queue** | What waits, for example "Seller applications" |
| **Level** | **Critical**: buyers or money are affected now. **Today**: finish it today. **Review**: a decision that can wait its turn |
| **Items** | How many wait |
| **Overdue** | How many waited longer than they should |
| **Waiting since** | How long the oldest one waits. It decides how late the queue is |
| **Overdue after** | The time this queue allows. Some items have a deadline of their own instead |

## Work through it

1. Stay on the tab **Needs action**, or choose **Critical** to see only that level.
2. Select a queue. Its list opens, already filtered to what waits.
3. Work on the oldest item first.
4. Come back and reload the page. The counts can be a minute old.

A few queues have no list of their own yet. The line then says "No list for these items yet".

## Which page opens

| Queue | Opens |
| --- | --- |
| Orders waiting for the seller to accept, courier problems, uncollected pickups | **Orders**, see [Orders](/admin/sales/orders/) |
| Orders past their delivery promise | **Shipments**, see [Shipments](/admin/fulfilment/shipments/) |
| Refunds pending | **Refunds**, see [Refunds](/admin/sales/refunds/) |
| Seller applications | **Seller requests**, see [Seller requests](/admin/inbox/seller-requests/) |
| Certificates to review | **Certification**, see [Certification](/admin/inbox/certification/) |
| Product versions, seller discounts | **Catalogue requests**, see [Catalogue requests](/admin/inbox/catalogue-requests/) |
| Offer edits, published offers to check | **Offer reviews**, see [Offer reviews](/admin/inbox/offer-reviews/) |
| Reviews held or reported | **Reviews**, see [Reviews](/admin/customers/reviews/) |
| Payouts, disputes, held money | The pages of **Accounting** |

## Example

At 9:00 the page shows "Orders waiting for the seller to accept", **Critical**, 4 items, 1 overdue, and "Seller applications", **Today**, 6 items, oldest 1 day. Sam opens the orders first: if a store does not answer in time, the platform cancels the order and refunds the buyer. The applications can wait until the orders are settled.

## If something goes wrong

| You see | Why | What to do |
| --- | --- | --- |
| "You can't see the work queue" | Your role works on none of the queues | Ask an admin who manages roles |
| "Couldn't load" on one line | That count failed. The other lines are right | Reload the page |
| A queue says 3, its list shows 2 | Somebody finished one a moment ago | Reload the page |
