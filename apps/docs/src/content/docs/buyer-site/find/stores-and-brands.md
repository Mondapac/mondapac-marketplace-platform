---
title: Stores and brands
description: The list of stores, the page of a store, following a store, and the pages of the brands.
reviewed: 2026-12-30
sidebar:
  order: 4
covers:
  - web:/sellers
  - web:/s/[slug]
  - web:/missing/s/[slug]
  - web:/account/stores
  - web:/brands
  - web:/brands/[slug]
sources:
  - apps/web/src/sellers/**
  - apps/web/src/seller/**
  - apps/web/src/brands/**
  - apps/web/src/account/my-stores.tsx
  - apps/web/messages/en.json#seller
  - docs/modules/storefront/storefront.md
---

A buyer can start from a store or from a brand instead of a product. A store is who sells. A brand is who makes the product.

- <i class="i-store"></i> **Where on the site:** `/sellers` and `/s/` with the name of the store; `/brands` and `/brands/` with the name of the brand.
- <i class="i-users"></i> **Who sees it:** everyone. Following a store needs an account.

![The page of a store with its name, its smallest order, the button Follow and the tabs Products, Offers, About and Certificates](../../../../assets/buyer/store.webp)

## The list of stores

A store is listed when it is approved and may sell. The buyer can filter by store type, certificate, delivery, offers, new sellers and smallest order. There is no filter or order by distance yet. The rating shows only while store ratings are on. A filter works only on what we know: a store that has not said how it delivers is not found by **Pickup**.

**Open now** and the line about opening hours show only while **Orders follow each store's hours** is on in **Settings**, **Order acceptance**. It is off by default, but on in the picture above.

## The page of a store

| Tab | What it shows | When it is not there |
| --- | --- | --- |
| **Products** | The offers of the store, with a search | Always there |
| **Offers** | Special prices and promotions | The store has no offer now |
| **About** | The text of the seller, delivery, smallest order | Always there |
| **Certificates** | Approved certificates of the store | It says that there are none |

The seller writes the text and the pictures in the seller panel, under the store profile. Phone and email are never shown, because problems go through Mondapac.

**A new store** shows **New seller** instead of a rating, until enough orders were rated.

## Follow a store

A buyer selects **Follow** and finds the store under **My stores**. The seller sees the first name and a customer code, never the email. A store can give a welcome offer to followers when promotions are on.

## When a store is closed

A store that is suspended or not published is not on the site. Its address says "We cannot find that page", and its products are hidden everywhere. Orders that were already paid go on, and the buyer still sees them.

## Brands

A brand comes from the catalogue. Its page shows the products of all stores. A brand that two people wrote in two ways can be merged in the admin panel, and the old address then leads to the right one.

## Example

A buyer asks why "Al Noor Bakery" is gone. Aisha opens the seller in the admin panel. It is suspended. She does not tell the buyer why, because that is between Mondapac and the store. She answers that the store does not sell at the moment, and that the buyer's open order is not touched.
