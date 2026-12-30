---
title: catalog
description: Categories, attributes, brands, products, photos and the offers of stores.
reviewed: 2026-12-30
covers:
  - module:catalog
sources:
  - apps/api/src/modules/catalog/domain/offer-handling.ts
  - apps/api/src/modules/catalog/domain/offer-review-policy.ts
  - apps/api/src/modules/catalog/contracts/permissions.ts
---

`catalog` is the largest module. It keeps what is sold: how products are described, who sells them and what waits for a check. It knows no price (`pricing`), no stock (`inventory`) and does not decide about a certificate (`certification`).

## Main ideas

- <i class="i-package"></i> **Product.** What a thing is: name, photos, category, attributes. It belongs to Mondapac (platform product) or to one store.
- <i class="i-columns"></i> **Variant.** One choice a buyer makes, such as 500 g or 1 kg.
- <i class="i-tag"></i> **Offer.** One store sells one product. Everything that is bought is bought through an offer, also a store's own product.
- <i class="i-layout"></i> **Category.** A place in the tree. It decides which attributes a product asks for.
- <i class="i-sliders"></i> **Attribute and attribute set.** The questions about a product. An attribute set is the list of questions of a category. The code calls it a feature set.
- <i class="i-file"></i> **Working copy and revision.** You edit a working copy. Sending makes a frozen revision, and publishing moves the pointer to it. So a live product never shows half an edit.

## How an offer goes live

| State | Meaning |
| --- | --- |
| Draft | The store is still writing |
| Waiting for the first check | Sent. An admin looks at it, or the review policy lets it through |
| Changes needed | An admin asked for something |
| Published | Buyers can find it, if it also has a price and stock |

Stores are checked less as they prove themselves. Which offers are checked is a policy that the Market sets, under **Settings › Offer review**.

## What talks to it

- The [seller panel](/api/reference/catalog/seller-products/), the [admin panel](/api/reference/catalog/admin-products/) and the [site](/api/reference/catalog/site/).
- `search` listens to its events and builds the index. The buyer site rarely reads products from here directly.
- `ordering`, `pricing`, `inventory` and many others ask its facades for names, variants and categories.

## Photos

A photo is decoded and written again, so nothing hidden in the file survives. The upload itself is not kept. The **photo studio** then makes the sizes and, when it is on, removes the background. That heavy work runs in a program of its own, the photo worker. See [Files and images](/developers/architecture/files-and-images/).

## Example

A bakery sells dates of a brand that is already in the catalogue. It finds the platform product, presses **Sell this**, and answers how it handles the goods: sealed as the maker packed it. That makes an offer, not a new product. The name and the photos come from the platform product, and two stores with the same dates appear under one product.

## When you change it

- Product text never says that something is halal, organic or certified. Only the badge of `certification` does. A check refuses such words.
- Never write a category's name into code. A new kind of goods is data: a category and its attribute set.
- A list with more than 50 rows is a [super list](/developers/apps/lists/).
- A change of a product or an offer must publish its event, or the search shows the old state.

## If something goes wrong

| You see | Look at |
| --- | --- |
| A published product is not in the search | Has the offer a price, stock and a store that may sell? Does the worker run? |
| A photo stays in its original look | The photo worker is not running, or the studio is off |
| An import is stuck | Its job row says at which line it stands. It can be resumed |
