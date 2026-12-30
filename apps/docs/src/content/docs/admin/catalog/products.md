---
title: Products
description: Find any product of the market, switch it on or off, delete it, and see what needs attention.
reviewed: 2026-12-30
sidebar:
  order: 1
covers:
  - admin:/catalog/products
sources:
  - apps/admin/messages/en.json#catalog.products
---

Every product of the market in one list: those that Mondapac made and those that stores made.

- <i class="i-package"></i> **Where:** in the menu, under **Catalogue**, select **Products**.
- <i class="i-users"></i> **Who can use it:** admins who can see products. Each action needs a permission of its own.

![The Products list with the category, the status, the number of offers and the scope of each product](../../../../assets/admin/daily/products.webp)

## A product and an offer

A **product** says what a thing is: name, photo, category, size. An **offer** says who sells it, for how much, and how many there are. Several stores can offer the same product.

- <i class="i-briefcase"></i> **Platform**: made by Mondapac. Any store that may sell in this category can add an offer.
- <i class="i-store"></i> **Seller**: made by one store. Changes come from the store, and you review them. See [Catalogue requests](/admin/inbox/catalogue-requests/).

## Find products that need attention

Select <i class="i-sliders"></i> **Filter** and use one of these:

- <i class="i-image"></i> **Photo status**, **Needs attention**: a photo is small, dark or blurry.
- <i class="i-tag"></i> **Brand**, **Typed, not linked**: the store typed a brand that is not in the list. See [Brands](/admin/catalog/brands/).
- <i class="i-receipt"></i> **Tax**, **Differs from category**: see [Correct the tax of products](/admin/catalog/correct-tax/).

## Switch a product off, or on again

1. Open the <i class="i-more-horizontal"></i> menu of the row and select **Deactivate…**. For many products, tick them and use **Bulk action**.
2. Read the window and select **Deactivate**.

Buyers stop seeing the product, and stores cannot add new offers to it. Offers are kept. Existing orders go on. With **Activate** everything is back at once.

## Delete a product

1. In the menu of the row, select **Delete…**.
2. Read how many offers end with it.
3. Type the code of the product, and select **Delete product**. The panel can ask for your two-step code.

:::caution[Deactivate first]
A deleted product is gone for buyers and stores, and all its offers end. Only the history of orders keeps it. If you are not sure, deactivate it.
:::

## Example

A maker calls back a batch of tahini. You search for "tahini", find the one product, and deactivate it at 9:05. From then on nobody can buy it, at any store. Orders that were already placed still go out, so you call every store that offers it, ask which open orders hold it, and refund the tahini. Two days later the maker gives the all-clear, and you select **Activate**.

## If something goes wrong

| You see | Why | What to do |
| --- | --- | --- |
| "3 skipped: can't be deleted." | These products never went live, or were deleted before | Nothing to do for them. The others are deleted |
| "The product's Offers changed while you were deciding." | A store added or ended an offer at that moment | Read the new number, and confirm again |
| "Too many products to sort by name." | The list is too long for this order | Search first, or sort by date |
| **Inactive**, but you did not do it | A colleague deactivated it, or it was imported as **Inactive** | Ask your colleagues before you select **Activate** |
