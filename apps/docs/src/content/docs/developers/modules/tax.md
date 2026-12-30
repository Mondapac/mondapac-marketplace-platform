---
title: tax
description: Tax rates with dates, the tax of each line, and what the adviser has confirmed.
reviewed: 2026-12-30
covers:
  - module:tax
sources:
  - apps/api/src/modules/tax/domain/rate-version.ts
  - apps/api/src/modules/tax/domain/adviser-topic.ts
  - apps/api/src/modules/tax/contracts/tax.facade.ts
---

`tax` works out how much tax is in an amount. It is the only module that does. It knows no country by name: Australia's rates are data of the Market.

## Main ideas

- <i class="i-calendar"></i> **Rate version.** A set of rates with a start date: draft, scheduled, cancelled or retired. An order uses the version that was in force when it was placed.
- <i class="i-tag"></i> **Tax category.** What kind of goods it is, for tax. In Australia there are taxable goods and GST-free goods, such as most basic food.
- <i class="i-store"></i> **Is the seller registered?** A store that is not registered for GST charges none. `sellers` knows the answer for each day.
- <i class="i-check"></i> **Adviser answer.** What the tax adviser said about one topic, with the letter. Some features stay closed until the answer for their topic is recorded.
- <i class="i-briefcase"></i> **Own registration.** From when Mondapac itself is registered.

## What talks to it

- The [admin panel](/api/reference/tax/admin/), under **Settings › Tax rates**.
- `ordering`, `cart`, `commission-payouts` and `reporting` ask it. It publishes no events and hears none.

## Example

A cake costs $11.00 with tax, and the rate is 10%. The tax inside is $11.00 × 10 ÷ 110 = $1.00. Bread for $4.00 is GST-free, so its tax is $0.00. The order freezes $1.00 and $0.00 on the two lines. If half of the cake is refunded, $0.50 of the tax goes back, also when the rate has changed since.

## When you change it

- A number of the law is never in code. It is a rate version, an adviser answer or a [law rule](/developers/modules/settings/).
- Test with two Markets. The second one in the tests has another rate and another currency.
- Prices in Australia include the tax. Another Market may add it on top, so ask for the way, do not assume it.
- Rounding: each line is rounded on its own, and a refund never gives back more than was taken.

## If something goes wrong

| You see | Look at |
| --- | --- |
| A product has the wrong tax | Its tax category, and the tax rule of its catalogue category |
| Checkout says tax is not available | No rate version is in force for that category. It never guesses |

How the whole of money fits together is on [Money, tax and payments](/developers/architecture/money/).
