---
title: Save a filter in the accounting lists
description: Keep a filter of payouts, held money, disputes, seller accounts, money checks, Stripe events, credit requests or ledger rows as a tab, for you or for every admin.
reviewed: 2026-12-27
sources:
  - apps/admin/messages/en.json#sales-lists.saved
  - apps/admin/src/sales/use-saved-tabs.tsx
  - apps/api/src/modules/commission-payouts/application/saved-filters/list-definitions.ts
  - apps/api/src/modules/payments/application/saved-filters/list-definitions.ts
  - apps/api/src/modules/wallet/application/saved-filters/list-definitions.ts
---

If you set the same filter every day, save it once. It becomes a tab of the list, after the tabs that are always there.

- <i class="i-layout"></i> **Where:** in the menu of the admin panel, under **Accounting**: **Payouts**, **Held money**, **Seller accounts**, **Disputes**, **Money checks**, **Stripe events**, **Store credit** (the list of credit requests) and **Ledger**.
- <i class="i-users"></i> **Who can use it:** every admin who can see the list. Sharing a filter with everyone needs a permission of its own, see [Who can share](#who-can-share).

## Save a filter

1. Open the list and select the tab you want to start from, for example **Paid**.
2. Select **Filter**, set one or more conditions and select **Apply**.
3. Select **Save filter…** beside the filters that are on.
4. Read the line at the top of the window: it says what is kept.
5. Write a **Name**.
6. Under **Who can use it**, choose **Only me** or **Everyone**. Without the permission to share there is no choice, and the filter is for you only.
7. Select **Save filter**. The new tab opens.

## What a saved filter keeps

| Kept | Not kept |
| --- | --- |
| The tab you started from | The text in the search box |
| The conditions of **Filter** | The seller, chosen in a filter or from a link |
| The sort, when it is not the usual one | The columns and the page you were on |

If a search or a seller is on when you save, the window says that it is not saved.

A date is kept as words, not as days. **Last 7 days** always means the seven days up to the day you open the tab. In credit requests, a filter on the requests you made yourself shows each admin their own requests.

When the lists of your Market use **Previous** and **Next** instead of page numbers, payouts, disputes, money checks, credit requests and the ledger have one fixed sort, so no sort is kept there.

## Change or delete a saved filter

1. Select **Manage filters** at the end of the tabs.
2. Rename the filter, move it up or down, change who can use it, or delete it.

You can always change your own filters. A filter that another admin shared can be renamed or deleted only by an admin with the permission to share, and its place among the tabs cannot be changed.

Deleting a shared filter removes the tab for every admin. It changes nothing in the payouts, disputes, accounts, differences, requests or ledger rows themselves.

## Who can share

The Platform Administrator can share filters in all these lists. For another admin, make a role that can see the list and has the share permission, then give the admin that role:

| List | Share permission |
| --- | --- |
| Payouts, disputes, money checks and the ledger | `commission-payouts.saved-filter.share` |
| Seller accounts | `payments.saved-filter.share` |
| Credit requests | `wallet.saved-filter.share` |

A shared filter is a tab only for admins who can see that list. It gives nobody access to more.

## Example

Every morning Sara checks the large payouts that needed an admin's approval and were paid. In **Payouts** she selects **Paid**, sets **Approval mode** to **By an admin**, **Created** to **Last 7 days** and **Transfer at least** to $1,000, and saves this as "Large, manual". Next week the tab shows the seven days up to that morning.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| **Save filter…** is not there | No condition is on, or you are on a saved tab already | Set a condition with **Filter**. A search alone cannot be saved |
| "A filter with this name already exists. Choose another name." | You, or for a shared filter another admin, used the name in this list | Write another name |
| "You can keep up to 50 saved filters. Delete one to save another." | You reached the limit of this list | Delete a filter you no longer use |
| "Up to 20 filters can be shared with everyone. Delete or unshare one first." | The list has as many shared filters as it can hold | Delete a shared filter, or save yours as **Only me** |
