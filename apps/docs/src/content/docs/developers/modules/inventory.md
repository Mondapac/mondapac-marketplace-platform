---
title: inventory
description: How many of each variant a store has, where, and how many are held for a checkout.
reviewed: 2026-12-30
covers:
  - module:inventory
sources:
  - apps/api/src/modules/inventory/domain/sellable-calculator.ts
  - apps/api/src/modules/inventory/contracts/inventory.facade.ts
---

`inventory` counts. It knows how many units of a variant a store has at each place, and how many of them are still free to sell. It is the module that stops two buyers from buying the last piece.

## Main ideas

- <i class="i-map-pin"></i> **Source.** A place with stock: the shop itself, a second shop, a store room.
- <i class="i-package"></i> **Stock item.** One variant of one offer at one source, with the number on hand.
- <i class="i-list-checks"></i> **Movement.** Every change of a number is a row that is never edited. The number on hand is always the sum of them.
- <i class="i-clock"></i> **Reservation.** Units held for one checkout. It is active for a limited time, then committed when the order is paid, or released.

At one place, what is free is **on hand, minus what is held**. If a store has several places, a buyer can buy what the fullest one has free. The places are not added up. A hold that is past its time does not count, even before the job has cleaned it up.

## What talks to it

- The [seller panel](/api/reference/inventory/seller/) for places, numbers and the low-stock mark.
- `ordering` reserves, commits, cancels and records what was handed over.
- `cart` and `search` only want to know whether there is some.

## Work in the background

It hears from `identity` that there is a new store, and from `catalog` that an offer or a variant is gone. Jobs end old reservations every minute and delete finished ones.

## Example

A store has 3 jars of honey. Ali starts to pay for 2, so 2 are held. Sara sees 1 left and cannot put 2 in an order. Ali's card is declined and he leaves. When his hold ends, 3 are free again. Nobody did anything, and the number on hand never changed.

## When you change it

- Always lock the stock items in the order of their ids. There is a named statement for this. Another order makes two checkouts wait for each other for ever.
- Never set a number without a movement. Both are saved in the same transaction.
- Repeat every call in your test. A payment message can arrive twice.

## If something goes wrong

| You see | Look at |
| --- | --- |
| Sold out, but the store has stock | Reservations of open checkouts, or stock at a source that is not in use |
| `conflict.retry` under load | Two checkouts wanted the same item. The app tries again |
