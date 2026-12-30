---
title: pricing
description: Regular prices, special prices, cost, and the stop for a price that jumps.
reviewed: 2026-12-30
covers:
  - module:pricing
sources:
  - apps/api/src/modules/pricing/domain/jump-policy.ts
  - apps/api/src/modules/pricing/domain/price-series.ts
  - apps/api/src/modules/pricing/contracts/pricing.facade.ts
---

`pricing` knows what one variant of one offer costs, now and on any day in the past. Discounts and coupons are not here: they belong to `promotions`, which starts from this price.

## Main ideas

- <i class="i-tag"></i> **Regular price.** The normal price. A new one never overwrites the old one. It is a new record with a start.
- <i class="i-receipt"></i> **Special price.** A lower price between two moments.
- <i class="i-check"></i> **Effective price.** What counts now: the special price if one runs, else the regular one. It is worked out, never stored by others.
- <i class="i-flag"></i> **Price hold.** A regular price that moves too far from the last one waits for an admin. Until then the old price stays. How far is too far is set by the Market.
- <i class="i-lock"></i> **Cost.** What the store paid. It is the store's secret: buyers never see it, and it is in no event.

An amount is always a whole number of the smallest unit, with its currency: `{ "amount": 1250, "currency": "AUD" }` is 12.50 dollars.

## What talks to it

- The [seller panel](/api/reference/pricing/seller/) to set prices, and the [admin panel](/api/reference/pricing/admin/) for the holds.
- `cart` and `ordering` ask for the effective price at the moment they need it.
- `search` hears that a price changed.

## Work in the background

A special price can start at midnight, when nobody presses a button. A job that runs every minute announces each start and end, so that the search and the site follow.

## Example

Dates cost $12.50. The store types $125.00 by mistake. The price is far above the last one, so it is held, and the store sees "waiting for a check". Buyers still pay $12.50. The admin rejects it, the store types $13.50, and that is live at once.

## When you change it

- Use the whole numbers and compare them by multiplying. Never use a decimal number for money.
- Anything that carries the cost needs a review by the security tester.
- Read a price with an instant. "The price" without a time is a mistake that shows at midnight.

## If something goes wrong

| You see | Look at |
| --- | --- |
| The store changed a price and buyers see the old one | The held prices in the admin panel, **Inbox › Pricing** |
| "Your total changed" at checkout | The price moved while the buyer was paying. That is right |
