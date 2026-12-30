---
title: Add or edit a product
description: Make a platform product that stores can offer, with its category, tax, photos and variants.
reviewed: 2026-12-30
sidebar:
  order: 2
covers:
  - admin:/catalog/products/new
  - admin:/catalog/products/[id]/edit
sources:
  - apps/admin/messages/en.json#catalog.productForm
---

You make a **platform product** for goods that many stores sell, such as a known brand of rice. You describe it once, and each store adds its own price and stock.

- <i class="i-plus"></i> **Where:** in the menu, under **Catalogue**, select **Products**, then **Add product**.
- <i class="i-users"></i> **Who can use it:** admins who can edit platform products. A product of a store is changed by that store, not here.

![The form of a platform product: title, description, images, status and organisation](../../../../assets/admin/daily/product-edit.webp)

## Add a product

1. Select **Add product** and choose the **Product type**. It decides which fields there are. You cannot change it after the first save.
2. Write the **Title** and the **Description**, as on the pack, in English.
3. Choose the category. A product can be in up to three. The **Primary** one counts for the tax and the details.
4. Check the **Tax category**. It comes from the category. If this product is different, choose the right one and write why.
5. Choose the **Storage temperature**: **Ambient**, **Chilled** or **Frozen**. Set **Dangerous goods** for batteries, sprays and the like, because some couriers refuse them.
6. Fill in the **Product details**. Their fields come from the category.
7. Select **Save draft**. After the first save you can add photos and variants.
8. Under **Images**, select **Upload images**: JPG, PNG or WebP, at least 1200 pixels on the long side.
9. Select **Publish**, and again **Publish** in the window.

Now stores can find it and add their offers. Buyers see it as soon as one offer is on sale.

:::caution[No certificate words]
A title or a description must not say "halal", "kosher" or "organic". A badge comes only from an approved certificate, and it stands on the offer of a store. The form refuses such words.
:::

## Sizes and flavours

1. Choose what the product comes in, for example size or colour. You can choose two.
2. Choose the options, for example 500 g and 1 kg.
3. Tick the combinations that exist.
4. If you have them, add the barcode, the weight for shipping and photos for each one.

After you publish, you cannot change what it varies on. You can still add combinations, and one time a second type, such as colour next to size. A product that is sold in one size gets **Add sizes** for later. This cannot be undone.

## Change a live product

Change what you need and select **Save revision**. Buyers still see the old version. Select **Publish revision** when it is ready. Depending on **Approval rules**, a second admin looks at the change.

The switch **Active** stops all sales of the product at once, without deleting anything.

Lower on the page:

- <i class="i-tag"></i> **Tags**: up to 10 from the list. They help buyers find the product. See [Tags](/admin/catalog/tags/).
- <i class="i-link"></i> **Related products**: up to 12 products for the row "Picked for this product" on the buyer's page. These changes save by themselves, without **Save revision**.

## Add the certificate of the maker

If the maker holds a certificate for exactly this product, publish the product first. Then open **Product certifications** and select **Add certificate**. Fill in the type, the issuer, the manufacturer, the number and the dates, add the file, and select **Send for review**. A colleague checks it under [Certification](/admin/inbox/certification/). Stores can use it only where the category allows it, and only for sealed, original packs.

:::note[Not switched on yet]
In Australia a maker's certificate does not give a badge yet. Until Mondapac switches this on, the store needs a certificate of its own.
:::

## Example

Five stores ask for the same dates. You add "Medjool dates" with the category Dried fruit and the storage **Ambient**. You make two sizes, 500 g and 1 kg, and publish. In the evening three stores offer the 500 g box, from $11.90 to $13.50.

## If something goes wrong

| You see | Why | What to do |
| --- | --- | --- |
| "To publish: choose a category, choose the storage temperature." | These fields are still empty | Fill them in |
| "Product text can't include certification words like "halal"." | A word in the text promises a certificate | Take it out |
| "Choose a more specific category. Products can't go on a department or group." | The category is too wide | Choose one below it |
| "Someone published a newer revision." | A colleague was faster | Select **Reload**, then make your change again |
| "This product does not exist, or it is not a platform product." | It belongs to a store | Ask the store to change it |
