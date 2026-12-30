---
title: Delivery methods and areas
description: How the buyer site decides where we deliver, which methods a buyer can choose, and why one is grey.
reviewed: 2026-12-30
sidebar:
  order: 3
covers:
  - web:/account/addresses
  - web:/help/delivery
sources:
  - apps/web/src/delivery/**
  - apps/web/src/checkout/delivery-section.tsx
  - apps/web/messages/en.json#deliver
  - docs/modules/storefront/storefront.md
---

Two questions stand behind every delivery: do we deliver to this place, and how can this store send it there today? This page explains both, so that you can answer a buyer who sees no delivery.

- <i class="i-map-pin"></i> **Where on the site:** **Deliver to** in the header, the address book in the account, and the delivery step of checkout.
- <i class="i-users"></i> **Who sees it:** everyone sets a place. Only buyers with an account save addresses.

![The window Choose where to deliver with a suburb, a postcode, two saved addresses and the button Confirm location](../../../../assets/buyer/deliver-to.webp)

What the window shows depends on the two services of Mapbox in [Connections](/admin/settings/connections/):

- <i class="i-map-pin"></i> **Address search and maps:** the buyer searches an address or moves the pin on the map.
- <i class="i-search"></i> **Address search only:** the buyer searches an address. There is no map.
- <i class="i-pencil"></i> **None of them, as in the picture:** the buyer types the suburb and the postcode.

## Do we deliver there?

The areas come from **Settings**, **Service areas**. A postcode belongs to an area that is open for delivery, or to none.

- <i class="i-check"></i> **Inside:** everything works.
- <i class="i-ban"></i> **Outside:** the buyer can look around and save the address, but checkout does not take it.
- <i class="i-help"></i> **We could not check:** the page says so. It does not say "no", and checkout waits for a real answer.

A guest's place is only a guess from the connection until the buyer confirms it. We keep the suburb and the postcode, not the exact point.

## Which methods can the buyer choose?

| Method | Who can offer it | Why it may be missing or grey |
| --- | --- | --- |
| **Pickup** | A store with a pickup address | "Pickup isn't offered by this store" |
| **Instant** | A courier that is on | No courier can reach the address now |
| **Same day** | The same, until the cut-off time | "Same-day delivery closes at …" is over |
| **Scheduled** | The same, on the days that can be booked | "No delivery windows are left" |

Three things must agree: the method is on for the Market ([Delivery rules](/admin/settings/delivery-rules/)), the store supports it, and the address is in reach. All couriers are off until an admin switches one on.

## The price

The price of a courier, plus the margin of the Market. Each store has its own delivery, so a cart of two stores can have two prices. A price is good for some minutes. If it changed when the buyer pays, checkout shows the old and the new one and charges nothing.

## Example

A buyer in Ipswich writes: "I cannot choose Same day." Aisha checks: the postcode is inside the area, the store supports same day, and it is 3:20 pm. The cut-off is 2 pm. She answers: "Order before 2 pm for the same day, or choose Scheduled for tomorrow morning."

## If something goes wrong

| What the buyer sees | Look at |
| --- | --- |
| "We do not deliver to … yet." | **Service areas**: is the postcode in an open area? |
| "No courier can deliver this to your address" | Is a courier on, and does it reach the address? |
| "We could not get a delivery price." | The courier does not answer. Other methods still work |
| No map in the window | The map key is missing, see [Connections](/admin/settings/connections/). Typing an address still works |
| "The map did not load. You can carry on without it." | The browser or the connection of the buyer, or a map key that does not allow this site |
