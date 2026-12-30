---
title: Catalogue requests
description: Check new and changed products, new offers and seller discounts before buyers see them.
reviewed: 2026-12-30
sidebar:
  order: 4
covers:
  - admin:/review
  - admin:/review/products/[productId]/revisions/[revisionId]
sources:
  - apps/admin/messages/en.json#catalog.queue
  - apps/admin/messages/en.json#catalog.version
  - apps/admin/messages/en.json#catalog.review
---

Sellers write their own products. Some changes go live by themselves, others wait here until an admin has read them: a new product, a new name, new photos, another category.

- <i class="i-inbox"></i> **Where:** in the menu, under **Inbox**, select **Catalogue requests**.
- <i class="i-users"></i> **Who can use it:** admins who can see products, and for the tab **Promotions** admins who manage promotions. To decide, your role needs the right to approve products.

The page has three tabs: **Product revisions**, **Offers** and **Promotions**.

![The tab Product revisions: the product, the store, whether it is new or an update, and what changed](../../../../assets/admin/daily/catalogue-requests.webp)

## Decide on a product

A **revision** is one version of a product as the seller sent it. While it waits, buyers still see the version before it. A new product stays hidden.

1. Select a line. The page puts **This version** next to **Published**, and marks what is **Added**, **Removed** or **Changed**.
2. Read the name and the description. A text may not claim something that needs a certificate.
3. Look at every photo with **View large**. A photo must not show a certification mark, because buyers would take it for a checked badge.
4. Read the warnings. **Check for a duplicate** means that a barcode is already on another product. **Same photo used by another seller** means you should ask whether the seller may use it.
5. Under **Confirm each check**, tick what you have checked.
6. Select **Approve**, or **Send back** with a reason.

![A new product under review: its texts, its photo and the checks before Approve](../../../../assets/admin/daily/product-version.webp)

- <i class="i-check"></i> **Approve:** the version is live at once.
- <i class="i-arrow-left"></i> **Send back:** the seller sees the reason and can send a new version.

If the tax category differs from the one the product's category gives, you must write why you accept it. See [Correct the tax of products](/admin/catalog/correct-tax/).

:::caution[Taking down a photo cannot be undone]
**Take down** deletes the photo's files. It is never shown again and cannot be used in a new version. If the photo is only not good enough, send the version back instead.
:::

## Decide on an offer

The tab **Offers** holds offers that were never on sale before. Open the **⋯** menu of a row and select **Approve…** or **Send back…**. An approved offer is on sale at once and the seller is told. An offer you send back stays off sale until the seller sends it again.

The same offers, with the reason why each one waits, are on [Offer reviews](/admin/inbox/offer-reviews/).

## Decide on a seller's discount

The tab **Promotions** holds discounts that sellers made or changed. Read the state first:

- **Not live until approved:** buyers do not get the discount yet.
- **Live now:** buyers already get it, and you check it afterwards.
- **Goes live on its start date:** buyers get it from that day, unless you reject it.

Open one to see its rule, the products and the store, and approve or reject it. A rejected promotion cannot be started again. The seller sees your reason and your note.

## Decide on many at once

Tick rows, open **Bulk action** and select **Approve ticked…** or **Send back ticked…**. Product versions that need a check by hand are skipped, because a bulk approval never ticks a check for you. Versions whose tax category differs from the category are skipped too. You find them still in the list.

## Example

A store sends a new photo for "Lamb mince". The line shows **Update**. With **View large** you see a halal mark printed on the photo. Buyers would take it for a checked badge. You select **Send back** and choose the reason **Photos**. Buyers go on seeing the old photo, and the store can keep selling the product.

## If something goes wrong

| You see | Why | What to do |
| --- | --- | --- |
| "Tick every check to approve." | A check is open | Tick it, or send the version back |
| "This version changed since you opened it." | The seller sent a newer one | Select **Reload** and read it again |
| "The product is not published, so the offer can't go on sale yet." | The product itself waits for a decision | Decide on the product first, then on the offer |
| "This seller can't sell right now, so the offer can't be approved." | The store is suspended or not approved yet | Look at the store's page first |
