---
title: What is Mondapac
description: One marketplace, many local stores, and certificates you can check.
reviewed: 2026-12-26
sources:
  - docs/adr/0010-catalog-scope-and-offer-as-unit-of-sale.md
---

Mondapac is an online marketplace. Many local stores sell on one site, and a buyer pays for all of them in one checkout. The first market is Australia, and it starts in Greater Brisbane.

## Who does what

| Who | Where they work | What they do |
| --- | --- | --- |
| **Buyer** | The buyer site | Finds products, pays, and receives or collects the order |
| **Seller** | The seller panel | Lists products, sets prices and stock, prepares orders |
| **Mondapac team** | The admin panel | Checks sellers and certificates, arranges delivery, helps when something goes wrong |

## An example

Alex buys bread from a bakery and meat from a butcher in one checkout.

1. Alex pays once.
2. Mondapac makes one order for the bakery and one for the butcher. Each store sees only its own part.
3. Each store packs its part and marks it ready.
4. Alex receives a delivery from each store, or collects the order in person, as chosen at checkout.
5. If the bakery has run out of one loaf, it marks that loaf unavailable. Alex gets the money for that loaf back. The butcher's part does not change.

## Certificates

A product can show a certificate badge, such as Halal, only when Mondapac has an approved certificate for it that has not expired. A seller cannot write such a claim in the name or the text of a product. So a buyer can trust the badge, whichever store sells the product.
