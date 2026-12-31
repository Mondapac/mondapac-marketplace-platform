---
title: The page of a seller
description: What each tab of a store holds, and how to suspend a store or help an owner who lost a phone.
reviewed: 2026-12-31
sidebar:
  order: 2
covers:
  - admin:/sellers/[sellerId]
  - admin:/sellers/[sellerId]/customers
  - seller:/support-session
sources:
  - apps/admin/messages/en.json#sellers.tabs
  - apps/admin/messages/en.json#sellers.access
  - apps/admin/messages/en.json#sellers.owner-reset
  - apps/admin/messages/en.json#sellers.open-panel
  - apps/admin/messages/en.json#sellers.extra-categories
  - apps/admin/messages/en.json#sellers.activities
  - apps/admin/messages/en.json#offer-review.seller
---

Everything Mondapac knows and decides about one store is on this page.

- <i class="i-store"></i> **Where:** open **Sellers** and select a store.
- <i class="i-users"></i> **Who can use it:** admins who can see sellers. Each tab and each card needs its own permission, so you may see fewer.

![The page of a store on the tab Overview: what needs attention, the health score, money and links to its orders and certificates](../../../../assets/admin/daily/seller-overview.webp)

## The tabs

| Tab | What you find and do there |
| --- | --- |
| **Overview** | What needs attention, health, sales, commission, rating, and links to the store's orders, refunds and certificates |
| **Business details** | The approved details, the register check, GST, the Seller terms, and **Cultures** the store may sell under |
| **Selling & delivery** | Opening hours, **Offer review**, **Extra categories**, **Business activities**, delivery methods and the refund limit |
| **Money** | Payout holds, the commission rate, payout terms and the ledger |
| **Plan & features** | The membership plan, the photo studio, AI writing help and the blog |
| **Owner & security** | The owner, the invitation, two-step sign-in and past suspensions |
| **Activity** | Who changed what, and when, in plain words such as "Changed a seller's commission". With access to the [audit log](/admin/audit-logs/activity/) you also see records that only mention the store, such as a payout hold, and each action opens its record |

Some cards work at once when you move a switch. Others wait until you select **Save**. The heading above each group says which: **Takes effect now**, **Saved with Save** or **Saved on its own**.

## Decide how strictly offers are checked

On **Selling & delivery**, the card **Offer review** has three switches:

- <i class="i-check"></i> **Trusted from start:** new offers go on sale without a review, apart from the ones that are always checked. Use it for a store you know well.
- <i class="i-search"></i> **Full review:** every first publication waits for an admin.
- <i class="i-ban"></i> **Stop:** first publications and important edits wait for an admin, whatever the market setting is.

Each switch asks you to confirm and to give a reason. **Trusted from start** and **Stop** also need your two-step code. The seller is not told when you change them.

## Change what a store may sell

**Business activities** decide which categories a store reaches. Change the main activity when the store really does something else, and write a reason. This and the extra categories need your two-step code.

For an exception, use **Extra categories**: select **Add categories**, pick them, write a reason and, if you like, an **End date**. If you remove one later, the store keeps what it already sells there but cannot add new products.

With **Allow proposals**, under **May propose categories**, the store can suggest shelves for its own shop. You decide on them in [Categories](/admin/catalog/categories/), on the tab **Category proposals**. **Stop proposals** closes the ones that wait.

## Suspend a store

:::caution[This stops the whole store]
Everyone on the seller's team is signed out and cannot sign in, buyers cannot buy from the store, and the platform holds its payouts. Look at the open orders first: nobody at the store can answer or pack them after this.
:::

1. Open the page of the store.
2. At the top, beside **Orders**, select **Suspend…**
3. Write the **Reason for the seller**: what was wrong, and what has to change. The owner reads it in an email and when signing in, so leave internal notes out.
4. Select **Suspend seller**.

To open the store again, select **Lift suspension**. The team can sign in again and gets an email. The payout hold does not end with the suspension. Release it on the tab **Money**, or the store is not paid. See [Held money](/admin/accounting/held-money/).

## The owner lost the phone and the recovery codes

1. First make sure that you talk to the owner. Call the number the store registered, not the number that called you.
2. Open **Owner & security**, or the **More actions** menu at the top, and start the reset of the two-step sign-in.
3. Select **Send link**.

The owner gets an email. Nothing changes until the owner opens the link and confirms. Then two-step sign-in is off, all devices of the owner are signed out, and only the password protects the account. Ask the owner to set up two-step sign-in again on the same day.

## See the panel as the seller sees it

Use this when a seller asks for help and you want to see the same page. You only look: nothing can be changed, sent or downloaded.

1. At the top, beside **Orders**, select **Open seller panel**. The button is there for an approved store, when your role may open seller panels.
2. Choose why you need to open it, then select **Continue** and enter your two-step code.
3. Select **Open in a new tab**. The button works once, within one minute.
4. In the new tab, select **Continue**.

A yellow bar at the top names the store and you, and says when the visit ends. That is after 30 minutes, or after 15 minutes without use. Select **Close the panel** when you are done.

- <i class="i-clock"></i> **It is recorded.** The audit log keeps who opened which store, why, every page that was seen, and when the visit ended.
- <i class="i-lock"></i> **Some pages stay closed.** You see the store's orders with their notes, and its certificates. You do not see customers, discounts, campaigns, the team, costs or the bank account. The assistant and all downloads are off.
- <i class="i-key"></i> **Never ask a seller for a password.** You do not need it.

## See the customers of a store

On **Overview**, under **Go to**, select **Customers**. You see how many people bought from the store, follow it, or joined through its invite link, month by month and as a list.

## Example

A buyer complains that Kedron Family Butchers ships late. You open the store. **Overview** says "Seller health needs a look", and **Orders ready late** is the measure that pulls it down. Under **Selling & delivery** you see that the store paused twice last week with "Not enough staff". You call and agree on shorter opening hours. No switch was needed.

## If something goes wrong

| You see | Why | What to do |
| --- | --- | --- |
| "The store owner does not use two-step sign-in, so there is nothing to reset." | The owner only needs the password | Tell the owner to select **Forgot password?** on the sign-in page |
| "This seller's status changed after the page was opened." | A colleague was faster | Select **Read the page again** |
| "Someone is signed in to a seller account in this browser." | A seller's session is open in the same browser, and it is never replaced | Sign out of it, or use another browser. Then open the panel again |
| "… parts saved before the code was cancelled. The rest are still unsaved." | You closed the window for the two-step code | Select **Save** again |
| "This seller has the most extra categories allowed (…). Remove one first." | Ended ones count too | Remove an ended one, or change the business activity |
