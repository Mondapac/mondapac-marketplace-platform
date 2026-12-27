---
title: New Seller terms
description: Ask sellers to accept a new version of the Seller terms, and see who has not done it yet.
reviewed: 2026-12-27
sources:
  - apps/admin/messages/en.json#sellers.seller-terms
  - apps/admin/src/sellers/seller-terms-card.tsx
  - apps/admin/src/content/pages/seller-terms-warning.tsx
  - apps/api/src/modules/sellers/domain/terms-request.ts
offByDefault:
  switch: The rule Sellers accept new Seller terms
  where: "Settings, Rules, under Law & tax. The starting value is Ask nobody"
  before:
    - Mondapac has approved the words of the emails
    - The sentence "The stop of sales is not in use yet" is out of the Seller terms, when you choose to stop sales
    - Every store has an owner who can sign in, because only the owner can accept
---

Every seller accepts the Seller terms when it applies. When you publish a new version later, the platform can ask your approved sellers to accept that one too. If they do not do it in time, their sales can stop.

- <i class="i-layout"></i> **Where:** the choice is in **Settings**, **Rules**, in the row **Sellers accept new Seller terms**. The state of one seller is in **Sellers**: select the seller, open **Business details** and go to **New Seller terms**.
- <i class="i-users"></i> **Who can use it:** Platform Administrators change the rule, with a two-step code. Roles that can see sellers read the state.

## The three choices

| Choice | What sellers get | What stops |
| --- | --- | --- |
| **Ask nobody** (the starting value) | Nothing | Nothing |
| **Ask and remind sellers** | An email and a notice in the seller panel, then one reminder | Nothing |
| **Ask sellers, then stop their sales** | The same, and one more email when sales stop | Buyers cannot buy from a seller who has not accepted when the days are over |

**Days to accept** is 30 at the start. The days are counted from the day after the seller is asked, in the seller's own time zone. **Reminder before the end** is 7 days at the start.

## What happens after you publish

1. You publish the page **Seller terms**. Every version counts as new, also when you only corrected a word. The page editor reminds you of this. Use only text and questions on this page: sellers cannot accept terms with a picture.
2. Within about 15 minutes the first sellers are asked. At most 500 emails go out in each quarter of an hour, so with many sellers it takes longer. The days of each seller start when that seller is asked.
3. The owner of the store reads the terms in the seller panel and accepts them. The request ends at once.
4. If nobody accepts and the rule stops sales, buying from that store closes at the end of the last day. It opens again as soon as the owner accepts.

A seller who has never accepted any version, for example an old one, is asked too.

If you publish another version while a seller is still being asked, it gets a new email and the full number of days again. A seller whose sales have already stopped does not get new days: it stays closed until it accepts the newest version.

## What the stop means

- <i class="i-store"></i> **Stops:** finding the seller's products, adding them to a cart, and checkout.
- <i class="i-clipboard"></i> **Goes on:** the orders the seller has, its payouts, its new products and their review.

Buyers never see the reason.

## See where a seller stands

| **New Seller terms** says | What it means |
| --- | --- |
| **Nothing asked** | Nothing is asked now. The seller accepted the newest version, or the rule asks nobody |
| **Waiting for the seller** | The seller was asked. You see the version, the last day and whether sales stop after it |
| **Sales stopped** | The days are over. Only the owner of the store can open it again, by accepting |

**The email to the store owner has not gone out yet** means that nobody was told, for example because the store has no owner. Such a store is not stopped. After two days it is asked again, with all its days.

You cannot accept for a seller, also not when you are signed in as that seller.

## Turn it off again

Choose **Ask nobody** or **Ask and remind sellers** in the rule and let it start at once. Buying opens again for sellers who were stopped. Acceptances that were already given stay on record.

## Example

You publish version 5 of the Seller terms on 1 March, and the rule stops sales after 30 days. Noor Grocers is asked on the same day, so its last day is 31 March. The reminder goes out on 25 March. The owner accepts on 28 March and nothing stops. Another store does nothing: from 1 April buyers cannot buy from it, until its owner accepts on 3 April.
