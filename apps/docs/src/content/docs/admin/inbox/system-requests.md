---
title: System requests
description: Review what another admin changed, keep it, or put the old value back.
reviewed: 2026-12-30
sidebar:
  order: 8
covers:
  - admin:/system-requests
  - admin:/system-requests/[requestId]
sources:
  - apps/admin/messages/en.json#system-requests
---

Some changes in the admin panel are too important for one person: a commission rate, a role, a category that disappears. A second admin looks at them here. This is how a mistake is found before it costs money.

- <i class="i-clipboard"></i> **Where:** in the menu, under **Inbox**, select **System requests**.
- <i class="i-users"></i> **Who can use it:** admins who can see system requests. To decide, your role needs the review permission of the area, for example Money or Catalogue. You never decide on your own change.

![The list of open requests with the reason, the area, the risk, the status and who asked](../../../../assets/admin/daily/system-requests.webp)

## Two kinds of request

Read the notice at the top of a request. It tells you which kind it is.

| Kind | What it means | **Approve** | **Reject** |
| --- | --- | --- | --- |
| **Already live** | The change works since the moment it was saved | Keeps it | Puts the previous value back |
| **Waits for approval** | Nothing has changed yet, for example two brands to merge | Does it now | Nothing happens |

## Review a request

1. Open the tab **Needs my review** and select a request.
2. Read **Why this change was made**.
3. Under **What changed**, compare **Before** and **After**. **Impact** counts what it touches, for example 214 products. A request that is not live yet shows **Requested action** instead.
4. If something is not clear, write a comment under **Activity**. The other admin can answer there.
5. Select **Approve**, or **Reject and revert** with a reason. For a request that waits, the button is **Reject**. The author reads the reason.

You cannot undo an approval. To change the value afterwards, somebody has to make a new change.

For a request with **High** risk you are asked for your two-step code.

:::caution[What a revert does not bring back]
The old value comes back, but not what happened in between. Orders and payouts made while the new value was live stay as they are. So review money changes on the same day.
:::

A request that waits too long is marked **Overdue**. It never closes by itself, and a live change stays live.

## Approve many at once

Tick rows and select **Approve selected**. This works only for requests with **Low** risk. The others need one look each.

## Take back your own change

Open **My requests**, select the request and choose **Withdraw my change**. Write a reason. A high-risk change also asks for your two-step code. The previous value comes back, if nobody has changed it since. For a request that still waits, the button is **Withdraw my request**, and nothing changes.

## Example

Dana sets the monthly revenue target and types 10,000 instead of 100,000. It is live at once and opens request SR-128. Sam opens it and sees **Before** 90,000 and **After** 10,000. He asks under **Activity**: "Is a zero missing?" Dana answers "Yes, sorry". Sam selects **Reject and revert**, and the target is 90,000 again.

## If something goes wrong

| You see | Why | What to do |
| --- | --- | --- |
| "You made this change, so you cannot approve or reject it." | A second person has to look | Ask a colleague, or withdraw it |
| "The value was changed again after this request, so it was not reverted…" | There is a newer change on top | Select **Open the newer request** and review that one |
| "You do not hold the review permission for this area" | Your role reviews other areas | Leave it to an admin of that area |
| "The values are visible only to the author and reviewers of this area." | The values are sensitive | Nothing |

Which areas are reviewed, and how risky they are, is set in **Settings**, **Approval rules**.
