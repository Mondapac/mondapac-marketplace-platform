---
title: Product page and offers
description: What stands on a product page, which store wins the first place, and what happens when a product is gone.
reviewed: 2026-12-31
sidebar:
  order: 3
covers:
  - web:/p/[id]
  - web:/missing/p/[id]
sources:
  - apps/web/src/product/**
  - apps/web/src/errors/unavailable-product.tsx
  - apps/web/messages/en.json#product
  - docs/adr/0010-catalog-scope-and-offer-as-unit-of-sale.md
---

A product can be sold by several stores. The page shows the product once, with one store chosen and the others below. Each store has its own price, stock, certificates and delivery.

- <i class="i-package"></i> **Where on the site:** `/p/` with the name and the number of the product.
- <i class="i-users"></i> **Who sees it:** everyone.

![A product page with the price, the store that sells it and the button Add to cart](../../../../assets/buyer/product.webp)

## Who writes what

| Part | Comes from |
| --- | --- |
| Name, photos, description, specifications | The product. For a product of Mondapac, only admins change it |
| Price, stock, special price, date on the pack | The offer of the store |
| Badge and **Certificates** | An approved certificate, see [Certificates and badges](/buyer-site/find/certificates/) |
| **Food and nutrition** | The seller, from the label. Hidden until food data is switched on |
| Reviews | Buyers. Hidden until reviews are switched on |
| Rows such as **Similar products** | **CMS**, **Showcases** |

## How the page behaves

- <i class="i-store"></i> **The chosen store:** its logo and name stand above the price; a store without a logo has a shop icon. A buyer who comes from a store sees that store first ("From the store you were browsing"). **Other sellers** lists the rest with their prices.
- <i class="i-package"></i> **Sizes and colours:** each choice has its own price and stock. An option without stock is struck through. If two options do not go together, the page says so and sells nothing until the buyer changes one.
- <i class="i-tag"></i> **Special price:** the old price stands beside it only when the store really asked it for long enough.
- <i class="i-alert-circle"></i> **Only a few left:** shows when the stock is low. The buyer cannot add more than there is.

## When the product is gone

If no store sells it any more, or the number was never used, the buyer sees "We cannot find that page" with a search and links.

## Example

Two stores sell basmati rice, 5 kg. Store A asks $19.50 and has the badge. Store B asks $18.00 and has none. A buyer opens the page from the page of store B: B stands first, without a badge. When the buyer chooses store A under **Other sellers**, A's offer has the badge. The badge belongs to the offer, never to the rice itself.

## If something goes wrong

| What the buyer says | Look at |
| --- | --- |
| "The price changed when I chose another size" | That is right: each size has its own price |
| "The photo is wrong" | Whose product it is. For a product of a seller, the seller corrects it, and the change is reviewed |
| "An allergen is missing" | Ask the buyer to use **Report a mistake** on the page. Diet labels are then hidden until somebody has checked |
| "I cannot add it to my cart" | The stock, and whether the store is taking orders |
