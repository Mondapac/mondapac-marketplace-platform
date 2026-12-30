---
title: Suspicious attributions
description: Check customers who joined through a store's invite link when something about it looks odd.
reviewed: 2026-12-30
sidebar:
  order: 4
covers:
  - admin:/customers/attributions
sources:
  - apps/admin/messages/en.json#customers.attributions
---

A store can invite its own customers with a link. A buyer who joins that way becomes an **exclusive customer** of the store: the buyer can get a discount, and the store pays less commission on these orders. That is worth money, so the platform watches for links that are used in an odd way.

- <i class="i-shield-check"></i> **Where:** in the menu, under **Customers**, select **Suspicious attributions**.
- <i class="i-users"></i> **Who can use it:** admins who can see customers. To reject or restore, your role needs the permission for it.

![The list of attributions with the store, the status, the reason and the flags](../../../../assets/admin/daily/attributions.webp)

## What you see

The page opens on **Suspicious**.

- <i class="i-alert-triangle"></i> **Link burst**: unusually many people joined through one link in a short time. That can be a good day at the shop, or a trick.
- <i class="i-ban"></i> **Seller's team**: a member of the store's own team used the link. The platform rejects these by itself, and they cannot be restored.
- <i class="i-check"></i> **Active** and <i class="i-x"></i> **Rejected** say whether the buyer counts as an exclusive customer now.

## Decide

1. Open the store and one or two of the customers from the <i class="i-more-horizontal"></i> menu of the row.
2. Ask yourself: do these people order like real buyers? Did the store hold an event on that day?
3. If all is well, leave it.
4. If not, tick the rows, open **Bulk action** and select **Reject…**, then **Reject**.

From then on, new orders of these customers have no discount for exclusive customers, and the store pays the normal commission. Orders already placed keep their terms. The accounts of the customers stay as they are. **Restore…** undoes your decision.

## Example

Forty people joined through the link of Taringa Fresh Produce on one Saturday. You look at five of them: four have ordered, from different suburbs. The store tells you about its stand at a street market. You leave them all active.

## If something goes wrong

| You see | Why | What to do |
| --- | --- | --- |
| "Not restorable: seller's team" | The person works at the store | Nothing. This is the rule |
| "Another change is in progress. Try again." | A colleague decides at the same time | Reload, and look again |
| "You can change up to … ticked attributions at once." | Too many rows are ticked | Use a filter, and do it in parts |
