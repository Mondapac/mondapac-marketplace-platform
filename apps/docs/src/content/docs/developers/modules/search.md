---
title: search
description: The index behind the search, the shelves, the filters and the suggestions of the buyer site.
reviewed: 2026-12-31
covers:
  - module:search
sources:
  - apps/api/src/modules/search/domain/search-query.ts
  - apps/api/src/modules/search/domain/offer-document.ts
---

Almost every product a buyer sees comes from `search`: the results, the category pages, the shelves of the home page and "bought together". It keeps a copy made for reading. It owns no truth, so its tables can be deleted and built again.

It uses the text search of PostgreSQL. There is no other search engine to install.

## Main ideas

- <i class="i-file"></i> **Offer document.** One row for each offer that can be shown, with name, category, price, stock state, badges and filters.
- <i class="i-store"></i> **Store document.** The same for stores.
- <i class="i-star"></i> **Shelf.** A row of products: best sellers, specials, recently viewed, or a showcase that an admin made.
- <i class="i-help"></i> **Search without a result.** What buyers searched for and did not find. The texts are kept for a short time and are a good hint about what to sell.

## What talks to it

- The buyer site, for [everything it lists](/api/reference/search/site/). These are open endpoints with a limit of their own.
- The assistant uses the same search. It cannot find what a buyer could not find.
- The admin panel previews a showcase with it.

## Work in the background

The index follows the events of `catalog`, `pricing`, `inventory`, `certification`, `sellers` and `identity`. A full rebuild runs every few hours and repairs what an event missed. Jobs also copy the ratings and check that each showcase still has something to show.

## Example

A store lowers the price of honey. `pricing` publishes "effective price changed". The worker gives it to `search`, which reads the offer again from `pricing` and `catalog` and writes one row. A moment later the honey is under "Specials". The event did not carry the price: a listener always reads the present state, so two events in the wrong order do no harm.

## When you change it

- A new field of a document needs three things: the row, the event that updates it, and the rebuild.
- The price and the stock here are only for showing. Checkout asks `pricing` and `inventory` again.
- A badge comes from `certification`, never from a word in the text.
- Try a new query on many rows. The site calls it on every page.

## If something goes wrong

| You see | Look at |
| --- | --- |
| New products do not appear | The worker. Without it the index stands still |
| Search is empty just after an install | Wait a minute. The first rebuild runs when the worker starts, and again after 15 seconds and longer waits if it fails |
| One product is wrong, others are right | Wait for the rebuild. If it is right after that, an event is missing |
| A shelf is empty | The rules of the showcase, and its health on **Showcases** |
