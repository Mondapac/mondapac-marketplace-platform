---
title: Sellers
description: Find a store, see who needs a look, and invite an owner for a store that has none.
reviewed: 2026-12-30
sidebar:
  order: 1
covers:
  - admin:/sellers
  - admin:/sellers/needs-a-look
  - admin:/sellers/without-owner
sources:
  - apps/admin/messages/en.json#sellers.list
  - apps/admin/messages/en.json#sellers.queues
  - apps/admin/messages/en.json#sellers.health-queue
  - apps/admin/messages/en.json#sellers.orphaned
---

The list of every store in the market, from the first sign-up to the ones that were suspended.

- <i class="i-store"></i> **Where:** in the menu, select **Sellers**.
- <i class="i-users"></i> **Who can use it:** admins who can see sellers.

![The list of sellers with the status, the owner and the health of each store](../../../../assets/admin/daily/sellers.webp)

## The tabs

| Tab | Who is in it |
| --- | --- |
| <i class="i-store"></i> **All sellers** | Every store |
| <i class="i-clock"></i> **Awaiting review** | Sent an application. See [Seller requests](/admin/inbox/seller-requests/) |
| <i class="i-pencil"></i> **Incomplete** | Started, but has not sent the application |
| <i class="i-mail"></i> **Changes needed** | You asked for changes and wait for the seller |
| <i class="i-check"></i> **Approved** | Can sell |
| <i class="i-ban"></i> **Not approved** | Was turned down |
| <i class="i-lock"></i> **Suspended** | Was stopped by an admin |

Select a store to open [its page](/admin/sellers/seller-page/). Saved tabs and export work as in [every list](/admin/get-started/lists/). To search or filter approved, not approved or suspended stores, use the tab **All sellers**.

## Useful filters

**Region**, **Map status** and **GST check** work only on the tab **All sellers**.

- <i class="i-map-pin"></i> **Service area** or **Region**: the stores of one place.
- <i class="i-tag"></i> **Commission rate**, **Own rate**: stores that do not pay the general rate.
- <i class="i-chart"></i> **Map status**, **Approved, not selling**: stores that could sell but do not. Add **Why not selling** to see, for example, who has **No product on sale**.
- <i class="i-receipt"></i> **GST check**: see [GST checks](/admin/sellers/gst-checks/).

## Stores that need a look

Every night the platform gives each store a health score from 0 to 100. It looks at orders the seller accepted late or had ready late, at lost disputes and at the rating of customers. The weakest of these sets the score. A store with only a few orders is shown as **New**, without a score.

1. At the top of the list, open **Queues** and select **Sellers that need a look**.
2. Choose a measure, for example **Orders ready late**, to see the stores it pulled down.
3. Open a store to see how the score moved, and talk to the seller.

Health only informs. Nothing happens to a store because of its score.

## Stores without an owner

A store that Mondapac prepared has no owner until somebody accepts the invitation.

1. Open **Queues** and select **Sellers without an owner**.
2. Open the **⋯** menu of the store and select **Invite owner…**
3. Type the **Email** and the **Owner name**, and select **Send invitation**.

Check the address twice: whoever opens the email becomes the owner of the store. Take it from your agreement with the store, or call the store on a number you already have. Never use an address from a call or an email you did not expect.

## Example

You want to help new stores to a first sale. You set **Map status** to **Approved, not selling** and **Why not selling** to **On sale, no order yet**, and save the filter as "First sale". On Monday the tab shows four stores. You call them and look at their prices and photos together.

## If something goes wrong

| You see | Why | What to do |
| --- | --- | --- |
| "That search matches too many sellers. Type more letters." | The text is very short | Type more of the name |
| **Not measured yet** in the column for health | The store has no measured night yet | Look again tomorrow |
| "Someone with this email already has an account. Use a different email." | An owner needs an address that is not in use | Ask for another address |
| "An invitation is already waiting for this seller." | Somebody invited the owner before | Wait, or look at **Owner & security** on the store's page |
