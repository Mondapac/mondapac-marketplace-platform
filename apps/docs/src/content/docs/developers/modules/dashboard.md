---
title: dashboard
description: The home pages of both panels and the seller map. It owns no data.
reviewed: 2026-12-30
covers:
  - module:dashboard
sources:
  - apps/api/src/modules/dashboard/dashboard.module.ts
  - apps/api/src/modules/dashboard/domain/seller-map-totals.ts
---

`dashboard` has **no tables**. It asks many modules a short question, "how many wait?", and puts the answers on one page. It exists so that no other module must know all the others.

## What it answers

- <i class="i-inbox"></i> **Work queue.** How many offers, certificates, requests and alerts wait, and how old the oldest is.
- <i class="i-clock"></i> **Now and Ahead.** Today's orders, and what comes in the next days.
- <i class="i-chart"></i> **Key numbers.** From `reporting`.
- <i class="i-list-checks"></i> **Tasks of a store.** For the home page of the seller panel.
- <i class="i-map-pin"></i> **Seller map.** Where stores and orders are, by postcode, never by street.

## How it works

Each card has the permission of its module. A person without it does not get the card, and the module is not even asked. If one module does not answer, its card says "not available", and the rest of the page is right.

Endpoints: [admin](/api/reference/dashboard/admin/) and [seller](/api/reference/dashboard/seller/).

## Example

An admin of the catalogue opens the panel. The page asks `catalog` and `certification` and leaves out `payments`. `catalog` answers "12 offers, the oldest since Monday". The admin presses the card and lands in the list, with the same filter as the count. The list shows 12.

## When you change it

- A new card needs a work-queue facade in the module that owns the work. Do not count here.
- The count and the list behind it must use the same rule. Else a person sees 12 and finds 11.
- Keep each question fast. The answers are kept for one minute, so a count can be a little old.

## If something goes wrong

| You see | Look at |
| --- | --- |
| A card is missing | The person's role |
| A card says "not available" | The log, with the correlation id of the request |
