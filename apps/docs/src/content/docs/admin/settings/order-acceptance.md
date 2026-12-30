---
title: Order acceptance
description: Decide who accepts a paid order, how long a seller has, and when a late order is cancelled.
reviewed: 2026-12-30
covers:
  - admin:/settings/order-acceptance
sources:
  - apps/admin/messages/en.json#order-acceptance-settings
  - apps/admin/src/order-acceptance/**
---

After a buyer has paid, the seller has to say yes to the order. Here you set how that works in the whole Market.

- <i class="i-receipt"></i> **Where:** open **Settings**, then **Order acceptance** under **Orders**.
- <i class="i-users"></i> **Who can use it:** to see it, the role needs `settings.order-acceptance.view`. To change it, it needs `settings.order-acceptance.manage` and a two-step code.

![The Order acceptance settings with the mode and the times to accept](../../../../assets/admin/rest/order-acceptance.webp)

## Manual or automatic

| Choice | What happens |
| --- | --- |
| **Manual** | Each paid order waits for its seller. **Without an answer in time it is cancelled and the buyer gets the money back** |
| **Automatic** | Each paid order is accepted at payment |

## The times

- **Time to accept:** one time for Instant and Same day orders, and one for Scheduled and Pickup orders. The second counts only inside business hours.
- **Target to accept:** a shorter time. A seller who is slower than this gets a late acceptance in the health score, which says how well a shop serves its buyers, but the order goes on.
- **Reminder before the deadline:** one more sound before the time runs out. 0 turns it off.
- **Business hours:** the days and hours that count, in the time zone of each seller.
- **Orders not ready:** an accepted order that is still not ready long after its time is cancelled and refunded. So is a pickup order that nobody collects. The buyer reads the last time to collect it on the page of the order and in the email.

## Stores' own opening hours

When **Orders follow each store's hours** is on, the hours of each shop count instead of the business hours, and buyers see whether a shop is open. Turning it on asks you first to confirm that the servers are ready. Leave it off until the technical team says so.

Under **Limits for stores** you set how far a shop can go: the longest pause, the longest closing, and the extra minutes when it is busy. A lower limit counts from a shop's next change.

## Example

Many butchers do not answer Same day orders in time on Friday afternoons, and buyers get refunds. Omid looks at the times. He leaves the time to accept as it is, and sets the reminder to a few minutes earlier. The panel rings once more while there is still time to answer.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| "The reminder must be shorter than both times to accept." | The reminder would come after the deadline | Enter fewer minutes, or 0 |
| "A target can't be longer than its time to accept." | The two times do not fit | Lower the target |
| "Business hours must close after they open." | The times are the wrong way round | Correct them |
