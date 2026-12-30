---
title: Free delivery by area and by seller
description: Set the order amount from which delivery is free, for one area or one seller.
reviewed: 2026-12-30
covers:
  - admin:/settings/free-delivery/areas
  - admin:/settings/free-delivery/sellers
sources:
  - apps/admin/messages/en.json#free-delivery-list
  - apps/admin/src/free-delivery-list/**
---

Delivery is free from a certain amount. The default amount stands on [Promotion rules](/admin/settings/promotion-rules/#set-free-delivery). Here you give single areas or sellers another one.

- <i class="i-package"></i> **Where:** open **Settings**, then **Free delivery by area** under **Marketing**. The list by seller opens from there or from **Promotion rules**.
- <i class="i-users"></i> **Who can use it:** admins whose role has `promotions.promotion.manage`. A lower amount asks for your two-step code.

![Free delivery by area with the amount of each area and whether it is its own or the default](../../../../assets/admin/rest/free-delivery.webp)

## Which list counts

Free delivery is earned in one of two ways, and you choose it on **Promotion rules**:

- **On the whole order:** the amount of the buyer's area counts. Use the list by area.
- **Per seller:** the amount of goods from one seller counts. Use the list by seller.

The other list shows a note that it is not used now. You can still prepare it.

## Change an amount

1. In the row, open **Actions** and select **Set amount**. For several rows, tick them and use **Bulk action**.
2. Enter the amount under **Free delivery from**.
3. Select **Set amount**.

**A lower amount means that Mondapac pays for more deliveries.** So it asks for your two-step code, once for the whole change. **Use default** removes the amount of the row.

The view **Unknown area** shows amounts of areas that are no longer in [Service areas](/admin/settings/service-areas/). No buyer uses them, so you can remove them.

## Example

Delivery is free from $80. Few people order in Logan. Sara ticks the area, sets $60 and enters her code. A buyer in Logan with a cart of $65 now pays no delivery. A buyer in Clontarf still does.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| "Nothing was changed" and "Your selection was cleared" | Somebody else changed amounts meanwhile | Look at the new amounts and select the rows again |
| "Buyers do not get free delivery now." | Free delivery is off | Turn it on in **Promotion rules** |
