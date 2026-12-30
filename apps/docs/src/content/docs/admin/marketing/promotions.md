---
title: Promotions
description: Find every discount of the marketplace, see what it costs, and pause, resume, approve or give it more budget.
reviewed: 2026-12-30
sidebar:
  order: 1
covers:
  - admin:/promotions
  - admin:/promotions/[promotionId]
sources:
  - apps/admin/messages/en.json#promotions
  - apps/admin/src/promotions/promotions-list.tsx
  - apps/admin/src/promotions/promotion-page.tsx
  - apps/admin/src/promotions/promotion-dialogs.tsx
---

A promotion is a discount with rules: what it gives, who gets it, when it runs and who pays for it. This page lists all of them, the platform's own and the ones sellers create.

- <i class="i-tag"></i> **Where:** in the menu of the admin panel, open **Marketing**, then **Promotions**.
- <i class="i-users"></i> **Who can use it:** admins whose role has `promotions.promotion.view`. To create or change one, the role needs `promotions.promotion.manage`.

![The Promotions list with the status, type, dates, uses and used budget of each promotion](../../../../assets/admin/rest/promotions.webp)

If the page says **Promotions are off**, no cart gets a discount. The main switch is on [Promotion rules](/admin/settings/promotion-rules/).

## What the states mean

| Status | Meaning | Do buyers get it? |
| --- | --- | --- |
| **Active** | It runs now | Yes |
| **Scheduled** | Its start is still to come | No |
| **Paused** | An admin or the seller stopped it. The row says who | No |
| **Waiting approval** | A person has to approve it first | No |
| **Budget used up** | All of its budget is spent | No |
| **Rejected** | It was declined and never comes back | No |
| **Ended** | Its end has passed | No |

**Funding** says who pays: **Platform** is Mondapac, **Seller** is the store, and **Shared** is both.

**Test** beside a name means that the discount is shown and counted, but no buyer gets money off. Promotions that Mondapac pays for stay in test mode until the tax adviser's answer on them is recorded. Promotions that a seller pays for run normally.

## Pause a promotion

1. Open the **Actions** menu of the row and select **Pause…**.
2. Read the window, then select **Pause promotion**.

New carts stop getting it at once. Orders that were already placed keep their discount. To start it again, select **Resume…**.

You can pause a seller's promotion too. The seller sees that Mondapac paused it and cannot resume it. Only an admin can.

To pause several, tick them and choose **Bulk action**, then **Pause…**. Only the ticked rows of the page you see are paused, and only those that run or are scheduled.

## Give it more budget

A promotion with a budget stops by itself when the budget is used up. From 80% it says **running low**, and a notice at the top of the list counts such promotions.

1. Open the **Actions** menu and select **Change budget…**.
2. Enter the **New total budget**. This is the new total, not the amount to add. It cannot be less than what is already used.
3. Select **Save budget**. A large budget asks for a two-step code.

If one buyer could then get more than the limit, the larger budget waits for a second admin. Until then the promotion runs on the old budget. If it is declined, the old budget stays.

A higher budget of a shared campaign changes its terms, so the sellers who joined leave it and must join again.

## See one promotion

Select its name. The page has up to five tabs:

| Tab | What you find |
| --- | --- |
| **Overview** | The rule in plain words, how many orders used it, the discount given, who paid, the budget and the dates |
| **Codes** | Only for unique codes: how many were made and used, and **Generate codes…** |
| **Credits** | Only when it gives store credit: what is reserved, paid or not paid, and why |
| **Sellers** | Only for a shared campaign: the stores that joined or left |
| **Activity** | Who created, changed, paused or resumed it, with the terms before and after |

### Generate unique codes

1. Open the **Codes** tab and select **Generate codes…**.
2. Enter how many codes, and how many orders each code is good for.
3. Read the summary, then select **Generate and download**.

:::caution[The codes are shown once]
You get the codes as a CSV file, one time only. They cannot be shown again, so keep the file safe. How many orders a code is good for cannot be changed later.
:::

## Approve a promotion

Two kinds of promotions wait for a person:

- <i class="i-store"></i> **A seller's promotion**, because the seller is new or the discount is high. You approve or reject it in **Inbox**, **Catalogue requests**.
- <i class="i-shield-check"></i> **A promotion of another admin** that can give one buyer more of Mondapac's money than the limit. A code for one friend would work like a gift, so a second admin looks at it.

For the second kind, open the promotion. The box **Waiting for a second admin** says how much one buyer can get and what the limit is.

1. Select **Approve…** or **Decline…**.
2. Confirm it. To approve, enter your two-step code.

An approved promotion starts on its start date, or at once if that has passed. A declined one is stopped for good, but it can be duplicated. You cannot approve what you made or changed yourself. You must be a Platform Administrator, have had this role for 3 days, and have the permission `promotions.gift-coupon.approve`. The person who asked must have had theirs for 3 days too.

## Find a promotion

Search by name or code. The tabs are **All**, **Active**, **Scheduled**, **Paused**, **Needs review** and **Ended**. <i class="i-sliders"></i> **Filter** narrows the list by type, who created it, funding, status and budget. **Export…** under **Bulk action** saves the list as CSV or XLSX.

A promotion is never deleted, because orders keep a record of the discount they got.

## Example

The code WELCOME10 has a budget of $500, and $430 is used. The row says **86% used, running low**. Sara wants it to last until its end date next week, so she selects **Change budget…**, enters 800 and saves. No second admin is needed here, so the code now stops at $800, or at its end date.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| "This promotion changed while you were looking." | Another admin or the seller changed it | Select **Reload** and look again |
| "This seller already has as many active promotions as the market allows." | A seller can have only so many at once | Pause another one of that seller first |
| "The budget cannot be less than what is already used." | Orders used more while the window was open | Enter a higher amount |
| "You made or changed this promotion, so another admin has to decide." | Nobody approves their own promotion | Ask another Platform Administrator, or lower what one buyer can get |
