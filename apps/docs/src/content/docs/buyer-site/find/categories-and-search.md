---
title: Categories and search
description: How the buyer site finds and sorts products, and why a product is missing from a list.
reviewed: 2026-12-31
sidebar:
  order: 2
covers:
  - web:/search
  - web:/c/[slug]
  - web:/c/[slug]/[sub]
sources:
  - apps/web/src/search/**
  - apps/web/src/catalog/**
  - apps/web/messages/en.json#catalog
  - apps/web/messages/en.json#search-results
  - docs/modules/search/search.md
  - docs/modules/storefront/product-listings.md
---

Search and the category pages show lists of products. This page explains what gets into a list and in which order.

- <i class="i-search"></i> **Where on the site:** the search box, `/search?q=…`, and a category such as `/c/bakery` or `/c/bakery/bread`.
- <i class="i-users"></i> **Who sees it:** everyone.

![A category with its smaller categories, the button All filters and the products](../../../../assets/buyer/category.webp)

## Which products show

A list holds offers, not products alone: one store that sells one product. An offer shows only when all of this is true:

1. The product and the offer are approved and published.
2. The store may sell: it is approved, and it is not suspended.
3. The category is active and visible.

Every page of a list asks this again at the moment it is opened. So a store that is suspended is gone from the lists at once.

## How search works

- <i class="i-pencil"></i> **It reads the name and the short text** of a product. The name counts more. The results are a plain list, best match first: no filters, no choice of order and no stores.
- <i class="i-list-checks"></i> **All words must fit.** Fewer words give more results.
- <i class="i-clock"></i> **Suggestions** come while the buyer types: products and stores. An empty field shows the buyer's own last searches and the **Popular searches** of the admin panel.
- <i class="i-shield-check"></i> **A certificate is never a search word.** Who types "halal" gets products with this word in the text. The badge alone says which ones are certified.

## Filters and order

A category page has two kinds of filter: the price, and the attributes of the category, for example the size or the origin. There is no choice of order yet, and no filter by store, certificate or delivery. A buyer who wants only halal products looks for the badge, or starts from **Sellers** with the filter **Halal certificate checked**.

How a long list goes on (page numbers, a button, or by itself while scrolling) is one setting for the whole site: **Settings**, **Product listings**.

## Example

A seller calls: "My new bread is not in the category Bakery." Tom checks in this order:

1. Is the offer approved? In the admin panel it says **Waiting for review**. That is the reason.
2. If it were approved: is the store open for sales, and is the product in this category?
3. If all is right: wait some minutes. The list follows a change by itself, and a full check runs several times a day.

## If something goes wrong

| What the buyer sees | Why | What to do |
| --- | --- | --- |
| "No results for …" | No name or short text has these words | Ask the seller to add the word to the name or the short text of the product. If nobody sells it, suggest another word to the buyer |
| Fewer products than the number says | Some offers were hidden a moment ago | Nothing. The number follows |
| "We could not load the results" | The search did not answer | Try again. If it stays, tell the technical team |
| An old link opens another address | A category got a new address, and the old one leads there | Nothing |
