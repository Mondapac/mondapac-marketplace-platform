---
title: Products
description: What a product is, how it gets on sale, and how to find and change one.
reviewed: 2026-12-26
covers:
  - seller:/products
  - seller:/products/[productId]
  - seller:/products/[productId]/edit
sources:
  - apps/seller/messages/en.json#catalog.products
  - apps/seller/messages/en.json#catalog.history
  - apps/seller/src/catalog/products-list.tsx
---

A **product** is the description of a thing: its name, photos, category and sizes. An **offer** is your promise to sell it: your price, your stock and your badges. This page is about products. See also [Offers](/seller/catalogue/offers/).

You sell in one of two ways:

- <i class="i-package"></i> **Your own product:** you describe it yourself. Use this for things only you make or sell. See [Add a product](/seller/catalogue/add-a-product/).
- <i class="i-store"></i> **A product that is already on Mondapac:** you only add your offer to it. Use this for branded goods that many stores sell. See [Offers](/seller/catalogue/offers/).

The **Products** page lists your own products.

- <i class="i-package"></i> **Where:** in the menu, under **Catalogue**, select **Products**.
- <i class="i-users"></i> **Who can use it:** members of your team whose role lets them see products. The buttons **Add product** and **Import** need a role that can change them.

![The Products page. Tabs for each stage, a search box, and a row for each product with its category, status and number of offers](../../../../assets/seller/products.webp)

## What the status means

| Status                                                      | Can customers see it?     | What you do                                                            |
| ----------------------------------------------------------- | ------------------------- | ---------------------------------------------------------------------- |
| <i class="i-pencil"></i> **Draft**                          | No                        | Finish it and select **Submit for review**                             |
| <i class="i-clock"></i> **In review**                       | Nothing yet, or the last approved version | Wait. We tell you the answer by email and in your notifications        |
| <i class="i-check"></i> **Published**                       | Yes                       | Keep it up to date                                                     |
| <i class="i-link"></i> **Matched**                          | As the Mondapac product   | Nothing. We joined it with the same product in the Mondapac catalogue  |
| <i class="i-ban"></i> **Paused**                            | No                        | Read the message on the product, then contact Mondapac                 |
| <i class="i-ban"></i> **Not published** or **Retired**      | No                        | Nothing. It is off the platform                                        |

## Change a product that is on sale

1. Open the product and select **Edit**.
2. Make your changes. A bar at the bottom tells you that you have unsaved changes.
3. Select **Save revision** to keep them without sending them.
4. Select **Submit for review**.

Customers keep seeing the old version until the new one is live. Some changes are always checked by us first: the name, photos, category, tax category, tags, barcodes and sizes you remove.

Prices and stock are not part of the product. You change them on the [offer](/seller/catalogue/offers/), and they do not need a review of the product.

## See what changed and who changed it

Open a product and go to **History**. Each version shows when it was submitted, by whom, and what was decided. If a version was sent back, the reason is there.

### When Mondapac corrects the tax category

Our team can correct the tax category of your product when it is wrong. You get one email that names the products, with the old and the new tax category.

- <i class="i-check"></i> **What changes:** the tax category of the product, from the next order on.
- <i class="i-package"></i> **What stays the same:** orders already placed, your prices, and what you have on sale.
- <i class="i-clock"></i> **Why:** open the product and go to **History**. The newest version shows the change and the reason under **Why**.

If a change of yours was waiting for our review on that product, submit it again. If you think the correction is wrong, reply to the email.

## Find a product

- <i class="i-search"></i> **By name or code:** type it in the search box.
- <i class="i-list-checks"></i> **By stage:** select a tab: **All**, **Drafts**, **Live**, **Inactive** or **In review**.
- <i class="i-sliders"></i> **By category, type and more:** select **Filter**. Each filter shows as a chip that you can remove.
- <i class="i-arrow-down"></i> **In another order:** select **Sort**.
- <i class="i-columns"></i> **With other details:** select **Columns** and choose what the table shows.

If you use the same filters often, save them. They become a tab that only you see, unless you share it with your store, which needs a permission.

## Work on many products at once

Tick the products, or select all products in the filter, then open **Bulk action** and select <i class="i-download"></i> **Export** for a CSV or XLSX file. To add or change many products, use [Import from a file](/seller/catalogue/import/).

## Example: a better photo

Aisha's honey is **Published** and sells well, but the photo is dark. She opens the honey, selects **Edit**, adds a photo taken near a window, makes it the main photo and selects **Submit for review**. Customers see the old photo until the new one is approved. The honey stays on sale the whole time.

## If something goes wrong

| You see                                                   | Why                                                          | What to do                                                                   |
| --------------------------------------------------------- | ------------------------------------------------------------ | ---------------------------------------------------------------------------- |
| "Mondapac paused this product."                           | We found a problem with it                                   | Read the reason in your email, or contact Mondapac                           |
| "View only"                                               | Your role can see products but not change them               | Ask the owner of the store (role **Seller Owner**)                           |
| A notification says that your changes were sent back      | The reviewer found a problem, for example with the photos    | Open the product, read the reason in **History**, correct it and submit again |
| The product is **Published** but customers cannot buy it  | It has no live offer, or no size has a price and stock       | Open the [offer](/seller/catalogue/offers/) and check its status             |
